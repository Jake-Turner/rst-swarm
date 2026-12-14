/**
 * Page audit contract (Testability #5): what a non-visual agent needs to know about a rendered
 * page. Pure: a probe adapter (Playwright/Chromium) gathers the raw facts, this module decides
 * what they mean, so the same page and the same facts always yield the same report.
 *
 * The goal is that a blind tester can distrust a screenshot without seeing it: a PNG is only
 * evidence if it is not blank, a stylesheet that did not load is a defect even when the page
 * "looks" fine, and a control under 48px is a defect even when it cannot be seen. Forced-colours
 * (Windows high contrast) is checked as a diff of computed styles, not as an eyeball judgement.
 */

/** One viewport, in CSS pixels. */
export interface Viewport {
	width: number;
	height: number;
}

/** `--viewports 390x844,1280x800` → the viewports a probe runs. */
export function parseViewports(spec: string): Viewport[] {
	const viewports: Viewport[] = [];
	for (const part of spec.split(",")) {
		const trimmed = part.trim();
		if (trimmed === "") continue;
		const match = /^(\d+)x(\d+)$/i.exec(trimmed);
		if (!match) throw new Error(`bad viewport "${trimmed}": expected <width>x<height>, e.g. 390x844`);
		const width = Number(match[1]);
		const height = Number(match[2]);
		if (width <= 0 || height <= 0) throw new Error(`bad viewport "${trimmed}": width and height must be positive`);
		viewports.push({ width, height });
	}
	if (viewports.length === 0) throw new Error("no viewports given: expected <width>x<height>, e.g. 390x844,1280x800");
	return viewports;
}

/** `390x844` — the form a viewport takes in the report and in evidence file names. */
export function formatViewport(viewport: Viewport): string {
	return `${viewport.width}x${viewport.height}`;
}

/** The touch-target minimum: WCAG 2.2 AAA (2.5.5 Target Size) and Apple's HIG both say 44px,
 * Material says 48px. The stricter 48px is the one a mobile audit should fail on. */
export const TOUCH_TARGET_MIN_PX = 48;

/**
 * A blank capture compresses almost to nothing, so its size per pixel is tiny. Measured on real
 * captures: a page of one heading and two buttons 0.021 bytes/px, a content-rich shop page
 * 0.06-0.15, an empty body 0.005-0.008. Below this, nothing was drawn whatever the pixel sample says.
 */
export const BLANK_PNG_BYTES_PER_PIXEL = 0.01;

/** A non-blank screenshot: at least 1% of sampled pixels differ from the most common one. */
export const MIN_NON_BLANK_RATIO = 0.01;

/** What the probe read back about the loaded stylesheets. */
export interface StylesheetLoad {
	/** <link rel="stylesheet"> elements in the document. */
	links: number;
	/** How many of those loaded (sheets.length > 0). */
	loaded: number;
	/** The urls that failed, for the report. */
	failed: string[];
}

/**
 * The stylesheet check: a page whose CSS did not arrive renders as unstyled HTML, which is a
 * defect no DOM assertion catches and a screenshot makes easy to misread as "the design is bad".
 * A page with no <link> at all is not a failure here — it may legitimately inline its CSS.
 */
export function classifyStylesheetLoad(load: StylesheetLoad): { stylesheetLoaded: boolean; detail: string } {
	if (load.links === 0) return { stylesheetLoaded: true, detail: "no external stylesheets linked" };
	if (load.loaded === 0) {
		return {
			stylesheetLoaded: false,
			detail: `0 of ${load.links} stylesheets loaded: ${load.failed.join(", ") || "no detail"}`,
		};
	}
	if (load.loaded < load.links) {
		return {
			stylesheetLoaded: false,
			detail: `${load.links - load.loaded} of ${load.links} stylesheets failed: ${load.failed.join(", ")}`,
		};
	}
	return { stylesheetLoaded: true, detail: `${load.links} stylesheets loaded` };
}

/** The digest of one PNG, from its pixels and its file size. */
export interface PngPixelDigest {
	width: number;
	height: number;
	bytes: number;
	/** Share of sampled pixels that differ from the most common sampled colour, 0..1. */
	nonBlankRatio: number;
}

/**
 * Is this PNG worth a human's attention? Two ways to be blank: almost every sampled pixel is the
 * same colour (a flat fill), or the file is too small for its own size (nothing was drawn). Both are
 * needed: a lone dark heading on white has few differing pixels but is not blank, and a page of
 * uniform light grey compresses well but has no differing pixels.
 */
export function classifyPngDigest(digest: PngPixelDigest): { blank: boolean; reason: string } {
	if (digest.bytes === 0) return { blank: true, reason: "no file: the screenshot was not written" };
	const pixels = digest.width * digest.height;
	const perPixel = pixels > 0 ? digest.bytes / pixels : 0;
	if (digest.nonBlankRatio < MIN_NON_BLANK_RATIO) {
		return {
			blank: true,
			reason: `only ${(digest.nonBlankRatio * 100).toFixed(2)}% of sampled pixels differ from the dominant colour`,
		};
	}
	if (perPixel < BLANK_PNG_BYTES_PER_PIXEL) {
		return {
			blank: true,
			reason: `${digest.bytes} bytes for ${digest.width}x${digest.height} is ${perPixel.toFixed(3)} bytes/px, under the ${BLANK_PNG_BYTES_PER_PIXEL} blank threshold`,
		};
	}
	return {
		blank: false,
		reason: `${(digest.nonBlankRatio * 100).toFixed(1)}% of pixels differ, ${digest.bytes} bytes`,
	};
}

/** One element whose rendered box is under the touch-target minimum. */
export interface TouchTargetViolation {
	/** CSS selector-ish path the probe can point a developer at. */
	selector: string;
	/** Rendered text, trimmed; empty for an icon-only control. */
	text: string;
	width: number;
	height: number;
	/** Distance in CSS pixels to the nearest other interactive control's box; null when it is the only one. */
	nearestNeighbourPx: number | null;
}

/** A control is under-size when either side is below the minimum. */
export function isTouchTargetViolation(width: number, height: number): boolean {
	return width < TOUCH_TARGET_MIN_PX || height < TOUCH_TARGET_MIN_PX;
}

/**
 * Distance between the nearest edges of two boxes; 0 when they overlap. For a violation it is the
 * spacing that decides whether a finger can miss: 2px apart is a mis-tap, 40px apart is not.
 */
export function boxGap(
	a: { x: number; y: number; width: number; height: number },
	b: { x: number; y: number; width: number; height: number },
): number {
	const dx = Math.max(0, Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width)));
	const dy = Math.max(0, Math.max(a.y - (b.y + b.height), b.y - (a.y + a.height)));
	return Math.round(Math.hypot(dx, dy) * 10) / 10;
}

/** Fill in `nearestNeighbourPx` for every control from the boxes of all of them. */
export function annotateNearestNeighbours<T extends { box: { x: number; y: number; width: number; height: number } }>(
	controls: ReadonlyArray<T>,
): Array<T & { nearestNeighbourPx: number | null }> {
	return controls.map((control, index) => {
		let nearest: number | null = null;
		controls.forEach((other, otherIndex) => {
			if (otherIndex === index) return;
			const gap = boxGap(control.box, other.box);
			if (nearest === null || gap < nearest) nearest = gap;
		});
		return { ...control, nearestNeighbourPx: nearest };
	});
}

/** Computed properties compared between normal and forced-colours rendering. */
export const FORCED_COLORS_PROPERTIES: ReadonlyArray<string> = [
	"color",
	"background-color",
	"border-top-color",
	"outline-color",
	"text-decoration-color",
];

/** One element whose computed style changed under forced colours. */
export interface ForcedColorsDiff {
	selector: string;
	property: string;
	normal: string;
	forced: string;
}

/**
 * Compare two computed-style snapshots of the same elements. A change is a finding, not a defect
 * by itself: forced colours are supposed to change colours. What must not change is *nothing* on
 * the page (forced colours had no effect, so the check proved nothing) or an element going
 * transparent, which is how a stylesheet hides a control from high-contrast users.
 */
export function diffComputedStyles(
	normal: ReadonlyArray<{ selector: string; styles: Record<string, string> }>,
	forced: ReadonlyArray<{ selector: string; styles: Record<string, string> }>,
): { diffs: ForcedColorsDiff[]; ineffective: boolean } {
	const forcedBySelector = new Map(forced.map((entry) => [entry.selector, entry.styles]));
	const diffs: ForcedColorsDiff[] = [];
	for (const entry of normal) {
		const after = forcedBySelector.get(entry.selector);
		if (!after) continue;
		for (const property of FORCED_COLORS_PROPERTIES) {
			const before = entry.styles[property] ?? "";
			const updated = after[property] ?? "";
			if (before !== updated) diffs.push({ selector: entry.selector, property, normal: before, forced: updated });
		}
	}
	// With nothing to diff there is no evidence either way, so "ineffective" stays false: it claims
	// only what it measured. A page with no interactive controls still gets a screenshot-checked report.
	return { diffs, ineffective: normal.length > 0 && diffs.length === 0 };
}

/** One required footer slot (company name, registration number, address, policy links…) and whether it shows. */
export interface StatutorySlot {
	name: string;
	present: boolean;
	text: string;
}

/** Report a footer slot by the element matching its selector: present when it renders visible text. */
export function classifyStatutorySlot(name: string, selector: string, text: string | null): StatutorySlot {
	const trimmed = (text ?? "").trim();
	return { name, present: trimmed !== "", text: trimmed === "" ? `no visible text in ${selector}` : trimmed };
}

/** Text that must be visible but is hidden by CSS: how a page keeps a disclaimer while hiding it from a screenshot. */
export interface HiddenDisclaimer {
	selector: string;
	text: string;
	/** Why it is invisible: display, visibility, opacity, size or clipping. */
	reason: string;
}

/** A disclaimer is hidden when any of the usual hiding tricks is applied to it or to its box. */
export function classifyHiddenDisclaimer(
	selector: string,
	text: string,
	style: { display: string; visibility: string; opacity: string; fontSizePx: number; width: number; height: number },
): HiddenDisclaimer | null {
	const reason =
		style.display === "none"
			? "display: none"
			: style.visibility === "hidden" || style.visibility === "collapse"
				? `visibility: ${style.visibility}`
				: Number(style.opacity) === 0
					? "opacity: 0"
					: style.fontSizePx < 1
						? `font-size: ${style.fontSizePx}px`
						: style.width < 1 || style.height < 1
							? `box collapsed to ${style.width}x${style.height}`
							: null;
	if (reason === null) return null;
	return { selector, text: text.trim(), reason };
}

/** One axe-core violation, reduced to what a non-visual reader needs. */
export interface AxeViolation {
	id: string;
	impact: string;
	help: string;
	/** Selectors of the offending nodes. */
	targets: string[];
}

/** The report for one url at one viewport. Deterministic: no timestamps, no durations. */
export interface PageAuditReport {
	url: string;
	viewport: Viewport;
	stylesheetLoaded: boolean;
	/** Why the stylesheet check passed or failed. */
	stylesheetDetail: string;
	pngDigest: {
		width: number;
		height: number;
		bytes: number;
		nonBlankRatio: number;
		blank: boolean;
		blankReason: string;
	} | null;
	touchTargetViolations: TouchTargetViolation[];
	forcedColorsDiffs: ForcedColorsDiff[];
	/** True when forced colours changed nothing: the check proved nothing about the page. */
	forcedColorsIneffective: boolean;
	statutorySlots: StatutorySlot[];
	hiddenDisclaimers: HiddenDisclaimer[];
	axeViolations: AxeViolation[];
}

/** Defects that make the report a failure: a defect list a tester can act on without a PNG. */
export interface AuditFindings {
	stylesheetMissing: boolean;
	blankScreenshot: boolean;
	touchTargetCount: number;
	forcedColorsIneffective: boolean;
	missingStatutorySlots: string[];
	hiddenDisclaimers: number;
	axeViolationCount: number;
	/** Names of the checks that found something, in a fixed order, for a one-line summary. */
	failed: string[];
}

export function classifyFindings(report: PageAuditReport): AuditFindings {
	const stylesheetMissing = !report.stylesheetLoaded;
	const blankScreenshot = report.pngDigest !== null && report.pngDigest.blank;
	const missingStatutorySlots = report.statutorySlots.filter((slot) => !slot.present).map((slot) => slot.name);
	const failed: string[] = [];
	if (stylesheetMissing) failed.push("stylesheet");
	if (blankScreenshot) failed.push("blank-screenshot");
	if (report.touchTargetViolations.length > 0) failed.push("touch-target");
	if (report.forcedColorsIneffective) failed.push("forced-colours-ineffective");
	if (missingStatutorySlots.length > 0) failed.push("statutory-slot");
	if (report.hiddenDisclaimers.length > 0) failed.push("hidden-disclaimer");
	if (report.axeViolations.length > 0) failed.push("axe");
	return {
		stylesheetMissing,
		blankScreenshot,
		touchTargetCount: report.touchTargetViolations.length,
		forcedColorsIneffective: report.forcedColorsIneffective,
		missingStatutorySlots,
		hiddenDisclaimers: report.hiddenDisclaimers.length,
		axeViolationCount: report.axeViolations.length,
		failed,
	};
}

/** Per-viewport findings plus the run's verdict. */
export interface AuditSummary {
	url: string;
	reports: PageAuditReport[];
	/** Checks that failed in at least one viewport, ordered as in AuditFindings.failed. */
	failed: string[];
	/** True when no viewport reported a defect. */
	ok: boolean;
}

export function summarizeAudit(url: string, reports: ReadonlyArray<PageAuditReport>): AuditSummary {
	const order = [
		"stylesheet",
		"blank-screenshot",
		"touch-target",
		"forced-colours-ineffective",
		"statutory-slot",
		"hidden-disclaimer",
		"axe",
	];
	const seen = new Set<string>();
	for (const report of reports) for (const name of classifyFindings(report).failed) seen.add(name);
	const failed = order.filter((name) => seen.has(name));
	return { url, reports: [...reports], failed, ok: failed.length === 0 };
}

/**
 * The one line a blinded tester reads first. Says which viewport and which checks failed, so the
 * report is useful without opening the JSON.
 */
export function formatFindingLine(report: PageAuditReport): string {
	const findings = classifyFindings(report);
	const head = `${formatViewport(report.viewport)} ${findings.failed.length === 0 ? "ok" : `FAIL: ${findings.failed.join(", ")}`}`;
	return `${report.url} ${head}`;
}

/**
 * Non-visual page probe: renders one local url in headless Chromium at each of several viewports and
 * prints one deterministic JSON report per viewport. It is the eyes a blinded tester does not have —
 * it answers "did the CSS arrive, is the PNG blank, which controls are under 48px, what does forced
 * colours do, is a statutory footer slot or disclaimer missing" without anyone looking at a picture.
 *
 * Chromium is driven through `agent-browser` (the same CLI the workers get), because no Playwright
 * package is installed here: agent-browser exposes the page's CDP endpoint, and forced-colours
 * emulation — for which agent-browser has no flag — goes over that endpoint directly.
 * All judgement lives in src/core/page-audit-contract.ts; this file only gathers facts.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
	annotateNearestNeighbours,
	classifyHiddenDisclaimer,
	classifyPngDigest,
	classifyStatutorySlot,
	classifyStylesheetLoad,
	diffComputedStyles,
	FORCED_COLORS_PROPERTIES,
	formatViewport,
	isTouchTargetViolation,
	type AxeViolation,
	type AuditSummary,
	type ForcedColorsDiff,
	type HiddenDisclaimer,
	type PageAuditReport,
	parseViewports,
	type StatutorySlot,
	summarizeAudit,
	type TouchTargetViolation,
	type Viewport,
} from "../../core/page-audit-contract.ts";

export interface ProbeOptions {
	url: string;
	viewports: Viewport[];
	/** Capture a PNG per viewport; defaults to on when EVIDENCE_DIR (or --evidence-dir) is set. */
	screenshot: boolean;
	/** Where PNGs go. Defaults to $EVIDENCE_DIR. */
	evidenceDir?: string;
	/** Required footer slots: name plus the selector that should hold them. */
	slots: Array<{ name: string; selector: string }>;
	/** Selectors whose text must be visible; hidden by CSS is a finding. */
	disclaimers: string[];
	/** Run the axe-core audit. */
	audit: boolean;
}

const USAGE = `usage: page-probe <url> [--viewports 390x844,1280x800] [--evidence-dir DIR] [--screenshot|--no-screenshot] [--slot NAME=SELECTOR]... [--disclaimer SELECTOR]... [--no-axe]

Renders <url> (a local http://127.0.0.1 URL or a file:// path) headless at each viewport and prints
{"summary":…,"reports":[…]} as JSON. With an evidence dir it also writes <viewport>-normal.png and
digests it, so a blind tester can tell a blank capture from a real one.`;

/** Thrown when the page could not be rendered or measured: a probe that cannot see is not a pass. */
export class ProbeError extends Error {}

export function parseProbeArgs(
	argv: ReadonlyArray<string>,
	env: { EVIDENCE_DIR?: string } = process.env,
): ProbeOptions {
	const positional: string[] = [];
	const slots: Array<{ name: string; selector: string }> = [];
	const disclaimers: string[] = [];
	let viewports = "390x844,1280x800";
	let evidenceDir = env.EVIDENCE_DIR;
	let screenshot: boolean | null = null;
	let audit = true;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] ?? "";
		const value = () => {
			const next = argv[++i];
			if (next === undefined) throw new Error(`${arg} needs a value`);
			return next;
		};
		switch (arg) {
			case "--viewports":
				viewports = value();
				break;
			case "--evidence-dir":
				evidenceDir = value();
				break;
			case "--screenshot":
				screenshot = true;
				break;
			case "--no-screenshot":
				screenshot = false;
				break;
			case "--slot": {
				const spec = value();
				const at = spec.indexOf("=");
				if (at <= 0 || at === spec.length - 1) throw new Error(`bad --slot "${spec}": expected NAME=SELECTOR`);
				slots.push({ name: spec.slice(0, at), selector: spec.slice(at + 1) });
				break;
			}
			case "--disclaimer":
				disclaimers.push(value());
				break;
			case "--no-axe":
				audit = false;
				break;
			case "--help":
			case "-h":
				throw new ProbeError(USAGE);
			default:
				if (arg.startsWith("-")) throw new Error(`unknown flag ${arg}\n\n${USAGE}`);
				positional.push(arg);
		}
	}
	const url = positional[0];
	if (url === undefined) throw new Error(USAGE);
	return {
		url,
		viewports: parseViewports(viewports),
		screenshot: screenshot ?? evidenceDir !== undefined,
		evidenceDir,
		slots,
		disclaimers,
		audit,
	};
}

/**
 * The agent-browser binary: the wrapper on PATH inside the sandbox, or the npx install outside it.
 * Returns null when neither exists, so the caller reports "cannot probe" rather than a page defect.
 */
export function findAgentBrowser(env: { PATH?: string; HOME?: string } = process.env): string | null {
	for (const dir of (env.PATH ?? "").split(":")) {
		const candidate = join(dir, "agent-browser");
		if (dir !== "" && existsSync(candidate)) return candidate;
	}
	const homes = [env.HOME ?? homedir(), homedir()];
	for (const home of homes) {
		const npxDir = join(home, ".npm", "_npx");
		if (!existsSync(npxDir)) continue;
		for (const entry of readdirSync(npxDir).sort()) {
			const candidate = join(npxDir, entry, "node_modules", ".bin", "agent-browser");
			if (existsSync(candidate)) return candidate;
		}
	}
	return null;
}

/** The Chrome build agent-browser should use, when the environment names one. */
export function findPlaywrightChrome(env: { PLAYWRIGHT_BROWSERS_PATH?: string } = process.env): string | null {
	const cacheDir = env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
	if (!existsSync(cacheDir)) return null;
	const builds = readdirSync(cacheDir)
		.filter((entry) => entry.startsWith("chromium-"))
		.sort()
		.reverse();
	for (const build of builds) {
		const bin = join(cacheDir, build, "chrome-linux64", "chrome");
		if (existsSync(bin)) return bin;
	}
	return null;
}

/**
 * A page-side script returning every fact the contract needs in one round trip (so the normal and
 * forced-colours snapshots describe the same DOM): control boxes and computed colours, stylesheet
 * counts, footer slot text, disclaimer styles.
 */
export function pageSnapshotScript(
	slots: ReadonlyArray<{ name: string; selector: string }>,
	disclaimers: ReadonlyArray<string>,
	/** Stylesheet hrefs that did not resolve to 2xx, which the page itself cannot see (opaque file://).
	 * Hrefs the page reports are exact, so they match here too. */
	failedHrefs: ReadonlyArray<string> = [],
): string {
	const props = FORCED_COLORS_PROPERTIES;
	const script = `(() => {
  const path = (el) => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && parts.length < 4; node = node.parentElement) {
      const id = node.getAttribute("id");
      if (id) { parts.unshift("#" + id); break; }
      const cls = (node.getAttribute("class") || "").trim().split(/\\s+/).filter(Boolean)[0];
      const tag = node.tagName.toLowerCase();
      const peers = node.parentElement ? [...node.parentElement.children].filter((s) => s.tagName === node.tagName) : [];
      const nth = peers.length > 1 ? ":nth-of-type(" + (peers.indexOf(node) + 1) + ")" : "";
      parts.unshift(tag + (cls ? "." + cls : "") + nth);
    }
    return parts.join(" > ");
  };
  const styles = (el) => {
    const cs = getComputedStyle(el);
    const out = {};
    for (const p of PROPERTIES) out[p] = cs.getPropertyValue(p);
    return out;
  };
  const controls = [];
  document.querySelectorAll('a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[role="link"],[role="tab"],[tabindex]:not([tabindex="-1"])').forEach((el) => {
    const r = el.getBoundingClientRect();
    controls.push({ selector: path(el), tag: el.tagName.toLowerCase(), text: (el.textContent || "").trim().slice(0, 60), box: { x: r.x, y: r.y, width: r.width, height: r.height }, styles: styles(el) });
  });
  const links = [...document.querySelectorAll('link[rel~="stylesheet"]')];
  const slots = SLOTS.map((spec) => {
    const el = document.querySelector(spec.selector);
    if (!el) return { name: spec.name, selector: spec.selector, text: null };
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const visible = r.width > 0 && r.height > 0 && cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
    return { name: spec.name, selector: spec.selector, text: visible ? (el.textContent || "").trim() : "" };
  });
  const disclaimers = DISCLAIMERS.map((selector) => {
    const el = document.querySelector(selector);
    if (!el) return { selector, text: "", style: null };
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return { selector, text: (el.textContent || "").trim(), style: { display: cs.display, visibility: cs.visibility, opacity: cs.opacity, fontSizePx: parseFloat(cs.fontSize), width: r.width, height: r.height } };
  });
  // Failed = the probe's preflight found nothing at this href, or the browser kept no sheet for it.
  const hrefOf = (l) => l.getAttribute("href") || "";
  const failed = links.filter((l) => KNOWN_FAILED.includes(hrefOf(l)) || !l.sheet).map(hrefOf);
  return JSON.stringify({
    forcedColorsActive: matchMedia("(forced-colors: active)").matches,
    stylesheets: { links: links.length, loaded: links.length - failed.length, failed },
    controls,
    slots,
    disclaimers,
  });
})()`;
	// Substituted rather than interpolated inline: the script body is plain page code, the data is JSON.
	return script
		.replace("PROPERTIES", JSON.stringify(props))
		.replace("SLOTS", JSON.stringify(slots))
		.replace("DISCLAIMERS", JSON.stringify(disclaimers))
		.replace("KNOWN_FAILED", JSON.stringify(failedHrefs));
}

/** The subset of the page snapshot the report is built from. */
export interface PageSnapshot {
	forcedColorsActive: boolean;
	stylesheets: { links: number; loaded: number; failed: string[] };
	controls: Array<{
		selector: string;
		tag: string;
		text: string;
		box: { x: number; y: number; width: number; height: number };
		styles: Record<string, string>;
	}>;
	slots: Array<{ name: string; selector: string; text: string | null }>;
	disclaimers: Array<{
		selector: string;
		text: string;
		style: {
			display: string;
			visibility: string;
			opacity: string;
			fontSizePx: number;
			width: number;
			height: number;
		} | null;
	}>;
}

/** One viewport's normal and forced-colours snapshots plus the capture and axe outcomes. */
export interface ViewportObservations {
	viewport: Viewport;
	normal: PageSnapshot;
	forced: PageSnapshot;
	png: { bytes: number; width: number; height: number; nonBlankRatio: number } | null;
	axe: AxeViolation[];
}

/**
 * One viewport's observations → its report. Pure, so the adapter test can check the mapping
 * (20px button, flat canvas, failed stylesheet, hidden disclaimer) without a browser.
 */
export function buildReport(url: string, observations: ViewportObservations): PageAuditReport {
	const { viewport, normal, forced } = observations;
	const stylesheet = classifyStylesheetLoad(normal.stylesheets);
	const touchTargetViolations: TouchTargetViolation[] = annotateNearestNeighbours(normal.controls)
		.filter((control) => isTouchTargetViolation(control.box.width, control.box.height))
		.map((control) => ({
			selector: control.selector,
			text: control.text,
			width: Math.round(control.box.width * 10) / 10,
			height: Math.round(control.box.height * 10) / 10,
			nearestNeighbourPx: control.nearestNeighbourPx,
		}));
	const styleDiff = diffComputedStyles(normal.controls, forced.controls);
	const forcedColorsDiffs: ForcedColorsDiff[] = styleDiff.diffs;
	const statutorySlots: StatutorySlot[] = normal.slots.map((slot) =>
		classifyStatutorySlot(slot.name, slot.selector, slot.text),
	);
	const hiddenDisclaimers: HiddenDisclaimer[] = [];
	for (const entry of normal.disclaimers) {
		if (entry.style === null) {
			hiddenDisclaimers.push({ selector: entry.selector, text: entry.text, reason: "element not found" });
			continue;
		}
		const hidden = classifyHiddenDisclaimer(entry.selector, entry.text, entry.style);
		if (hidden) hiddenDisclaimers.push(hidden);
	}
	let pngDigest: PageAuditReport["pngDigest"] = null;
	if (observations.png !== null) {
		const classified = classifyPngDigest(observations.png);
		pngDigest = { ...observations.png, blank: classified.blank, blankReason: classified.reason };
	}
	return {
		url,
		viewport,
		stylesheetLoaded: stylesheet.stylesheetLoaded,
		stylesheetDetail: stylesheet.detail,
		pngDigest,
		touchTargetViolations,
		forcedColorsDiffs,
		forcedColorsIneffective: styleDiff.ineffective,
		statutorySlots,
		hiddenDisclaimers,
		axeViolations: observations.axe,
	};
}

/**
 * Stylesheets the page links to that do not resolve, by the href the page shows. The browser's DOM
 * cannot be trusted for this: a 404 or a cross-origin file:// sheet keeps an empty `sheet` object
 * and browser-opaque contents, so a HEAD preflight on the hrefs is the one honest answer.
 */
export async function fetchStylesheetFailures(url: string): Promise<string[]> {
	const read = async (target: string): Promise<{ ok: boolean; body: string }> =>
		target.startsWith("file:")
			? {
					ok: existsSync(fileURLToPath(target)),
					body: existsSync(fileURLToPath(target)) ? readFileSync(fileURLToPath(target), "utf8") : "",
				}
			: await (async () => {
					const response = await fetch(target, { redirect: "follow" });
					return { ok: response.ok, body: await response.text() };
				})();
	const page = await read(url);
	if (!page.ok) throw new ProbeError(`${url} could not be read: nothing to probe`);
	const hrefs = [...page.body.matchAll(/<link\b[^>]*>/gi)]
		.filter((match) => /rel\s*=\s*["']?[^"'\s>]*\bstylesheet\b/i.test(match[0]))
		.map((match) => /href\s*=\s*["']([^"']+)["']/i.exec(match[0])?.[1])
		.filter((href): href is string => href !== undefined);
	const failed: string[] = [];
	for (const href of hrefs) {
		const target = new URL(href, url).href;
		try {
			if (!(await read(target)).ok) failed.push(href);
		} catch {
			failed.push(href);
		}
	}
	return failed;
}

/** The browser operations the probe needs, so the probe logic can be tested against a fake page. */
export interface BrowserDriver {
	navigate(url: string): Promise<void>;
	/** Stylesheet hrefs that the page should be told failed; empty when the driver cannot know. */
	stylesheetFailures?(): Promise<string[]>;
	viewport(viewport: Viewport): Promise<void>;
	evaluate(expression: string): Promise<string>;
	screenshot(path: string): Promise<void>;
	forcedColors(active: boolean): Promise<void>;
	axe(): Promise<AxeViolation[]>;
	close(): Promise<void>;
}

/** Probe one url at every viewport given. A viewport that throws aborts the run: no silent passes. */
export async function probePage(options: ProbeOptions, driver: BrowserDriver): Promise<AuditSummary> {
	const reports: PageAuditReport[] = [];
	try {
		await driver.navigate(options.url);
		const failedHrefs = (await driver.stylesheetFailures?.()) ?? [];
		for (const viewport of options.viewports) {
			await driver.viewport(viewport);
			const script = pageSnapshotScript(options.slots, options.disclaimers, failedHrefs);
			const normal = JSON.parse(await driver.evaluate(script)) as PageSnapshot;
			const png =
				options.screenshot && options.evidenceDir !== undefined
					? await capture(options.evidenceDir, viewport, driver)
					: null;
			const axe = options.audit ? await driver.axe() : [];
			await driver.forcedColors(true);
			const forced = JSON.parse(await driver.evaluate(script)) as PageSnapshot;
			await driver.forcedColors(false);
			reports.push(buildReport(options.url, { viewport, normal, forced, png, axe }));
		}
	} finally {
		await driver.close();
	}
	return summarizeAudit(options.url, reports);
}

/**
 * Screenshot into the evidence dir and digest its pixels. File names carry the viewport, so two
 * viewports never overwrite each other and a reviewer knows which is which.
 */
export async function capture(
	evidenceDir: string,
	viewport: Viewport,
	driver: BrowserDriver,
): Promise<ViewportObservations["png"]> {
	mkdirSync(evidenceDir, { recursive: true });
	const path = join(evidenceDir, `${formatViewport(viewport)}-normal.png`);
	await driver.screenshot(path);
	if (!existsSync(path)) return null;
	const bytes = readFileSync(path);
	const pixels = await decodePng(bytes);
	return { bytes: bytes.length, width: pixels.width, height: pixels.height, nonBlankRatio: pixels.nonBlankRatio };
}

/** Decode a PNG to its size and the share of pixels that differ from the most common colour. */
export async function decodePng(bytes: Buffer): Promise<{ width: number; height: number; nonBlankRatio: number }> {
	const sharp = (await import("sharp")).default;
	const image = sharp(bytes);
	const meta = await image.metadata();
	if (meta.format !== "png") throw new ProbeError(`expected a png capture, got ${meta.format ?? "unknown"}`);
	const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
	const pixel = info.channels;
	const counts = new Map<string, number>();
	let total = 0;
	// Sample every nth pixel: a 1280x800 page is a million pixels, and a blank page is blank in every one.
	const stride = Math.max(1, Math.floor((info.width * info.height) / 20_000));
	for (let index = 0; index + pixel <= data.length; index += pixel * stride) {
		const key = data.subarray(index, index + pixel).toString("hex");
		counts.set(key, (counts.get(key) ?? 0) + 1);
		total++;
	}
	if (total === 0) return { width: info.width, height: info.height, nonBlankRatio: 0 };
	const dominant = Math.max(...counts.values());
	return {
		width: info.width,
		height: info.height,
		nonBlankRatio: Math.round((1 - dominant / total) * 10_000) / 10_000,
	};
}

async function run(bin: string, args: ReadonlyArray<string>, timeoutMs: number): Promise<string> {
	try {
		return execFileSync(bin, args, { encoding: "utf8", timeout: timeoutMs, stdio: ["ignore", "pipe", "pipe"] });
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error);
		throw new ProbeError(`agent-browser ${args[0] ?? ""} failed: ${detail}`);
	}
}

interface CdpReply {
	result?: unknown;
	error?: { message: string };
}

/** Minimal CDP client: one page socket, request ids, no event handling beyond the replies. */
export async function connectPage(
	cdpWs: string,
): Promise<{ send(method: string, params?: unknown): Promise<CdpReply>; close(): void }> {
	const base = `http://${cdpWs.slice("ws://".length).split("/")[0]}`;
	const targets = (await (await fetch(`${base}/json/list`)).json()) as Array<{
		type: string;
		webSocketDebuggerUrl: string;
	}>;
	const page = targets.find((target) => target.type === "page");
	if (page === undefined) throw new ProbeError("no page target on the browser's CDP endpoint");
	const socket = new WebSocket(page.webSocketDebuggerUrl);
	const pending = new Map<number, (reply: CdpReply) => void>();
	let nextId = 0;
	socket.addEventListener("message", (event: MessageEvent) => {
		const message = JSON.parse(String(event.data)) as CdpReply & { id?: number };
		if (message.id !== undefined && pending.has(message.id)) {
			pending.get(message.id)?.(message);
			pending.delete(message.id);
		}
	});
	await new Promise<void>((resolveOpen, rejectOpen) => {
		socket.addEventListener("open", () => resolveOpen());
		socket.addEventListener("error", () => rejectOpen(new ProbeError("could not open the page's CDP socket")));
	});
	return {
		send(method, params) {
			return new Promise((resolveSend) => {
				const id = ++nextId;
				pending.set(id, resolveSend);
				socket.send(JSON.stringify({ id, method, params }));
			});
		},
		close() {
			socket.close();
		},
	};
}

/** agent-browser has no forced-colours flag, so the media feature is overridden over CDP. */
async function emulateForcedColors(
	send: (method: string, params?: unknown) => Promise<CdpReply>,
	active: boolean,
): Promise<void> {
	const reply = await send("Emulation.setEmulatedMedia", {
		features: active ? [{ name: "forced-colors", value: "active" }] : [],
	});
	if (reply.error) throw new ProbeError(`forced colours could not be emulated: ${reply.error.message}`);
}

/**
 * The real driver: agent-browser for navigation, viewport, screenshots and axe; the page's CDP
 * endpoint for script evaluation and forced-colours emulation.
 */
export async function chromiumDriver(
	bin: string,
	session: string,
	executablePath: string | null,
	options: { allowFileAccess?: boolean } = {},
): Promise<BrowserDriver> {
	const sessionArgs = ["--session", session];
	if (executablePath !== null)
		sessionArgs.push("--executable-path", executablePath, "--args", "--no-sandbox,--disable-dev-shm-usage");
	if (options.allowFileAccess) sessionArgs.push("--allow-file-access");
	const ab = (args: ReadonlyArray<string>) => [...sessionArgs, ...args];
	// agent-browser has no "launch" command: a page must be open before the session exposes its CDP endpoint.
	await run(bin, ab(["open", "about:blank"]), 60_000);
	let currentUrl = "about:blank";
	const cdp = await connectPage((await run(bin, ab(["get", "cdp-url"]), 30_000)).trim());
	const evaluate = async (expression: string): Promise<string> => {
		const reply = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
		if (reply.error) throw new ProbeError(`page script failed: ${reply.error.message}`);
		const outcome = (reply.result as { result?: { value?: unknown; description?: string } }).result;
		if (typeof outcome?.value !== "string") {
			throw new ProbeError(`page script returned no string: ${outcome?.description ?? "nothing"}`);
		}
		return outcome.value;
	};
	return {
		async navigate(url) {
			await run(bin, ab(["open", url]), 60_000);
			currentUrl = url;
		},
		async stylesheetFailures() {
			return fetchStylesheetFailures(currentUrl).catch(() => []);
		},
		async viewport(viewport) {
			await run(bin, ab(["set", "viewport", String(viewport.width), String(viewport.height)]), 30_000);
		},
		evaluate,
		async screenshot(path) {
			await run(bin, ab(["screenshot", path]), 60_000);
		},
		async forcedColors(active) {
			await emulateForcedColors(cdp.send, active);
		},
		async axe() {
			return parseAxe(await run(bin, ab(["a11y", "--json"]), 120_000));
		},
		async close() {
			cdp.close();
			// Only this session: "close --all" would kill every agent-browser session on the host, other tests and workers included.
			await run(bin, ab(["close"]), 30_000).catch(() => "");
		},
	};
}

/** Reduce axe-core's output to id, impact, help and node targets. */
export function parseAxe(raw: string): AxeViolation[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		throw new ProbeError("axe returned output that is not JSON");
	}
	const data = (parsed as { data?: { violations?: unknown }; violations?: unknown }).data ?? parsed;
	const violations = (data as { violations?: unknown }).violations;
	if (!Array.isArray(violations)) return [];
	return violations.map(
		(violation: { id?: string; impact?: string; help?: string; nodes?: Array<{ target?: string[] }> }) => ({
			id: violation.id ?? "unknown",
			impact: violation.impact ?? "unknown",
			help: violation.help ?? "",
			targets: (violation.nodes ?? []).flatMap((node) => node.target ?? []).slice(0, 10),
		}),
	);
}

/** Args → options → browser → JSON. */
export async function main(argv: ReadonlyArray<string>): Promise<string> {
	const options = parseProbeArgs(argv);
	const bin = findAgentBrowser();
	if (bin === null) {
		throw new ProbeError("agent-browser not found: it is on PATH inside the sandbox and in ~/.npm/_npx outside it");
	}
	const driver = await chromiumDriver(bin, `page-probe-${process.pid}`, findPlaywrightChrome());
	const summary = await probePage(options, driver);
	return `${JSON.stringify({ summary, reports: summary.reports }, null, 2)}\n`;
}

if (import.meta.main) {
	try {
		process.stdout.write(await main(process.argv.slice(2)));
	} catch (error) {
		process.stderr.write(`page-probe: ${error instanceof Error ? error.message : String(error)}\n`);
		process.exitCode = 1;
	}
}

/**
 * Command Center & Visual Review Queue (design P8: the swarm gathers evidence, a person judges).
 * Zero-dependency Node server: `node src/swarms/ui.ts [port]` (default 4710).
 *
 *  GET  /                          single-screen UI: Review Queue, Mission Control, HTSM Vault, Pace & Wave
 *  GET  /api/state                 runs, the review queue (core/review-queue.ts) + story/debrief/findings/evidenceMeta, decisions, trace tail
 *  GET  /api/vault                 living HTSM Vault notes (vault/<project>/product-elements/*.json) + coaching backlog
 *  GET  /api/pace                  today's pace plan + brief (core/budget-pace.ts over the billing config)
 *  GET  /evidence/<runId>/<agent>/<file>   safe static serving from runs/<runId>/evidence/<agent>/<file>
 *  POST /api/image-feedback        append {ts, runId, spec, agent, file, note} to runs/image-feedback.jsonl
 *  POST /api/decision              append {ts, runId, spec, sha, worktree, title, verdict, note, imageNotes}
 *
 * The queue logic is pure core; this file only reads runs/, vault/ and writes the two append-only files.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBillingConfig } from "../adapters/fs/billing-config.ts";
import { formatPaceBrief, type PacePlan, planPace } from "../core/budget-pace.ts";
import type { ProductElementNote } from "../core/htsm-vault.ts";
import {
	buildReviewQueue,
	compileRejectionNote,
	type Decision,
	type EvidenceImage,
	type ReviewItem,
	type RunSpecSummary,
	type RunSummary,
	runCreatedAt,
} from "../core/review-queue.ts";

const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".svg"]);
const BODY_LIMIT = 1_000_000;
const NOTE_LIMIT = 4000;
const FEED_LIMIT = 80;
const FEED_KEYS = ["kind", "t", "from", "to", "text", "agent", "tool", "id", "status", "verdict", "reason"];
/** A finding field is kept whole (no feed-tail truncation) up to this many characters. */
const FINDING_LIMIT = 2000;
/** The prompts tell testers a screenshot under 8 KB is blank; flag the same thing here. */
const SUSPECT_BLANK_BYTES = 8 * 1024;

/** A run as Mission Control lists it: outcome.json facts on top of RunSummary. */
interface UiRun extends RunSummary {
	costUsd: number;
	durationMs: number;
	reason: string;
}

interface UiRunRow {
	runId: string;
	createdAt: string;
	mode?: string;
	costUsd: number;
	durationMs: number;
	reason: string;
	specs: { spec: string; status: string; images: number }[];
}

/** One rst_finding tool call from a run's trace, kept uncut (each field capped at FINDING_LIMIT). */
export interface Finding {
	agent: string;
	problem: string;
	example: string;
	oracle: string;
}

/** One evidence file: its size, whether it looks blank, and its manifest.json metadata. */
export interface EvidenceMeta {
	bytes: number;
	suspectBlank: boolean;
	purpose?: string;
	url?: string;
	viewport?: string;
}

/** A queue item enriched with whatever RST story, debrief, findings and evidence metadata the run left behind. */
export interface UiReviewItem extends ReviewItem {
	story?: Record<string, unknown>;
	debrief?: Record<string, unknown>[];
	findings?: Finding[];
	evidenceMeta?: Record<string, EvidenceMeta>;
}

interface State {
	runs: UiRunRow[];
	queue: UiReviewItem[];
	decisions: Decision[];
	trace: { runId: string | null; events: Record<string, unknown>[] };
}

function readJsonl<T>(path: string): T[] {
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return [];
	}
	const rows: T[] = [];
	for (const line of text.split("\n")) {
		if (!line.trim()) continue;
		try {
			rows.push(JSON.parse(line) as T);
		} catch {
			// torn tail: a writer died mid-line
		}
	}
	return rows;
}

function imagesOf(runsDir: string, runId: string): EvidenceImage[] {
	const base = join(runsDir, runId, "evidence");
	if (!existsSync(base)) return [];
	const images: EvidenceImage[] = [];
	try {
		for (const agent of readdirSync(base).sort()) {
			const dir = join(base, agent);
			if (!statSync(dir).isDirectory()) continue;
			for (const file of readdirSync(dir).sort()) {
				if (IMAGE_EXT.has(extname(file).toLowerCase())) images.push({ agent, file });
			}
		}
	} catch {
		return images;
	}
	return images;
}

function readJsonFile<T>(path: string): T | undefined {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return undefined;
	}
}

/** Every rst_finding tool call in the run's trace, whole (not clipped to the feed limit), deduplicated. */
function findingsOf(runsDir: string, runId: string): Finding[] {
	const rows = readJsonl<Record<string, unknown>>(join(runsDir, runId, "trace.jsonl"));
	const seen = new Set<string>();
	const findings: Finding[] = [];
	for (const row of rows) {
		if (row.kind !== "tool" || row.tool !== "rst_finding") continue;
		const input = (row.input ?? {}) as Record<string, unknown>;
		const finding: Finding = {
			agent: str(row.agent),
			problem: str(input.problem).slice(0, FINDING_LIMIT),
			example: str(input.example).slice(0, FINDING_LIMIT),
			oracle: str(input.oracle).slice(0, FINDING_LIMIT),
		};
		if (!finding.problem && !finding.example) continue;
		const key = [finding.problem, finding.example, finding.oracle].join("\u0000");
		if (seen.has(key)) continue;
		seen.add(key);
		findings.push(finding);
	}
	return findings;
}

/** `<agent>/<file>` -> size + blank-suspect flag + the purpose/url/viewport the tester declared in manifest.json. */
function evidenceMetaOf(runsDir: string, runId: string): Record<string, EvidenceMeta> {
	const base = join(runsDir, runId, "evidence");
	const meta: Record<string, EvidenceMeta> = {};
	if (!existsSync(base)) return meta;
	try {
		for (const agent of readdirSync(base).sort()) {
			const dir = join(base, agent);
			if (!statSync(dir).isDirectory()) continue;
			const manifest = new Map<string, Record<string, unknown>>();
			const listed = readJsonFile<unknown>(join(dir, "manifest.json"));
			if (Array.isArray(listed)) {
				for (const entry of listed) {
					if (!entry || typeof entry !== "object") continue;
					const rec = entry as Record<string, unknown>;
					if (typeof rec.file === "string") manifest.set(rec.file, rec);
				}
			}
			for (const file of readdirSync(dir).sort()) {
				if (!IMAGE_EXT.has(extname(file).toLowerCase())) continue;
				const entry = manifest.get(file);
				const bytes = statSync(join(dir, file)).size;
				meta[`${agent}/${file}`] = {
					bytes,
					suspectBlank: bytes < SUSPECT_BLANK_BYTES,
					...(typeof entry?.purpose === "string" ? { purpose: entry.purpose } : {}),
					...(typeof entry?.url === "string" ? { url: entry.url } : {}),
					...(typeof entry?.viewport === "string" ? { viewport: entry.viewport } : {}),
				};
			}
		}
	} catch {
		return meta;
	}
	return meta;
}

/** Attach the run-level RST material the Review Queue renders alongside each spec. */
function enrichItem(runsDir: string, item: ReviewItem): UiReviewItem {
	const enriched: UiReviewItem = { ...item };
	const story = readJsonFile<Record<string, unknown>>(join(runsDir, item.runId, "story.json"));
	if (story) enriched.story = story;
	const debrief = readJsonFile<Record<string, unknown>[]>(join(runsDir, item.runId, "debrief.json"));
	if (Array.isArray(debrief)) enriched.debrief = debrief;
	const findings = findingsOf(runsDir, item.runId);
	if (findings.length) enriched.findings = findings;
	const evidenceMeta = evidenceMetaOf(runsDir, item.runId);
	if (Object.keys(evidenceMeta).length) enriched.evidenceMeta = evidenceMeta;
	return enriched;
}

function outcomeOf(runsDir: string, runId: string): Record<string, unknown> {
	try {
		return JSON.parse(readFileSync(join(runsDir, runId, "outcome.json"), "utf8")) as Record<string, unknown>;
	} catch {
		return {};
	}
}

/** Every runs/<id>/ directory that has an outcome.json, newest first (names start with a timestamp). */
function listRuns(runsDir: string): UiRun[] {
	if (!existsSync(runsDir)) return [];
	const runs: UiRun[] = [];
	for (const runId of readdirSync(runsDir).sort()) {
		if (runId.startsWith(".") || !existsSync(join(runsDir, runId, "outcome.json"))) continue;
		const outcome = outcomeOf(runsDir, runId);
		const images = imagesOf(runsDir, runId);
		const summary = Array.isArray(outcome.summary) ? (outcome.summary as Record<string, unknown>[]) : [];
		const specs: RunSpecSummary[] = summary.map((s) => {
			const build = (s.build ?? {}) as Record<string, unknown>;
			const drift = (s.drift ?? {}) as Record<string, unknown>;
			const spec = String(s.spec ?? "?");
			return {
				spec,
				title: typeof s.title === "string" ? s.title : spec,
				status: typeof build.status === "string" ? build.status : "unknown",
				sha: typeof drift.verifiedSha === "string" ? drift.verifiedSha : undefined,
				worktree: typeof s.worktree === "string" ? s.worktree : undefined,
				images: images,
			};
		});
		let mtime = new Date(0).toISOString();
		try {
			mtime = statSync(join(runsDir, runId)).mtime.toISOString();
		} catch {
			// keep the epoch fallback
		}
		runs.push({
			runId,
			createdAt: runCreatedAt(runId, mtime),
			mode: typeof outcome.mode === "string" ? outcome.mode : undefined,
			specs,
			costUsd: typeof outcome.costUsd === "number" ? outcome.costUsd : 0,
			durationMs: typeof outcome.durationMs === "number" ? outcome.durationMs : 0,
			reason: typeof outcome.reason === "string" ? outcome.reason : "unknown",
		});
	}
	return runs.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The newest run's trace tail, trimmed to the keys Mission Control shows. */
function traceTail(runsDir: string, runs: UiRun[]): State["trace"] {
	const runId = runs[0]?.runId ?? null;
	if (!runId) return { runId: null, events: [] };
	const lines = readJsonl<Record<string, unknown>>(join(runsDir, runId, "trace.jsonl"));
	const events = lines.slice(-FEED_LIMIT).map((raw) => {
		const slim: Record<string, unknown> = {};
		for (const key of FEED_KEYS) {
			const value = raw[key];
			if (value === undefined) continue;
			slim[key] = typeof value === "string" && value.length > 240 ? `${value.slice(0, 240)}…` : value;
		}
		return slim;
	});
	return { runId, events };
}

export function readState(runsDir: string): State {
	const runs = listRuns(runsDir);
	const decisions = readJsonl<Decision>(join(runsDir, "decisions.jsonl"));
	const queue = buildReviewQueue(runs, decisions).map((item) => enrichItem(runsDir, item));
	return {
		runs: runs.map((r) => ({
			runId: r.runId,
			createdAt: r.createdAt,
			mode: r.mode,
			costUsd: r.costUsd,
			durationMs: r.durationMs,
			reason: r.reason,
			specs: r.specs.map((s) => ({ spec: s.spec, status: s.status ?? "unknown", images: s.images?.length ?? 0 })),
		})),
		queue,
		decisions,
		trace: traceTail(runsDir, runs),
	};
}

/** One requested testability tool from runs/coaching-log.jsonl (deduplicated by tool). */
export interface VaultToolRequest {
	runId: string;
	tester: string;
	tool: string;
	why: string;
	payoff?: string;
}

/** One testing obstacle recorded in a PROOF debrief. */
export interface VaultObstacle {
	runId: string;
	tester: string;
	kind: string;
	obstacle: string;
	impact?: string;
}

export interface VaultState {
	projects: string[];
	notes: ProductElementNote[];
	coachingCount: number;
	toolBacklog: VaultToolRequest[];
	recentObstacles: VaultObstacle[];
}

/** `<runsDir>/../vault` unless HARNESS_VAULT_DIR overrides it (same rule the gardener uses). */
export function resolveVaultDir(runsDir: string): string {
	return resolve(process.env.HARNESS_VAULT_DIR ?? join(runsDir, "..", "vault"));
}

/** The living HTSM Vault across every modelled project plus the coaching tool/testability backlog. */
export function readVault(runsDir: string, vaultDir = resolveVaultDir(runsDir)): VaultState {
	const projects: string[] = [];
	const notes: ProductElementNote[] = [];
	if (existsSync(vaultDir)) {
		for (const project of readdirSync(vaultDir).sort()) {
			const elementsDir = join(vaultDir, project, "product-elements");
			if (!existsSync(elementsDir) || !statSync(elementsDir).isDirectory()) continue;
			const projectNotes: ProductElementNote[] = [];
			for (const file of readdirSync(elementsDir).sort()) {
				if (!file.endsWith(".json")) continue;
				const note = readJsonFile<ProductElementNote>(join(elementsDir, file));
				if (note) projectNotes.push({ ...note, project: note.project || project });
			}
			if (projectNotes.length === 0) continue;
			projects.push(project);
			notes.push(...projectNotes);
		}
	}

	const coaching = readJsonl<Record<string, unknown>>(join(runsDir, "coaching-log.jsonl"));
	const toolBacklog: VaultToolRequest[] = [];
	const recentObstacles: VaultObstacle[] = [];
	const seenTools = new Set<string>();
	for (const row of coaching) {
		const runId = str(row.runId);
		const tester = str(row.tester);
		for (const raw of Array.isArray(row.toolRequests) ? row.toolRequests : []) {
			if (!raw || typeof raw !== "object") continue;
			const request = raw as Record<string, unknown>;
			const tool = str(request.tool);
			if (!tool) continue;
			const key = tool.toLowerCase();
			if (seenTools.has(key)) continue;
			seenTools.add(key);
			toolBacklog.push({
				runId,
				tester,
				tool,
				why: str(request.why),
				...(str(request.payoff) ? { payoff: str(request.payoff) } : {}),
			});
		}
		for (const raw of Array.isArray(row.obstacles) ? row.obstacles : []) {
			if (!raw || typeof raw !== "object") continue;
			const obstacle = raw as Record<string, unknown>;
			recentObstacles.push({
				runId,
				tester,
				kind: str(obstacle.kind) || "testability",
				obstacle: str(obstacle.obstacle),
				...(str(obstacle.impact) ? { impact: str(obstacle.impact) } : {}),
			});
		}
	}

	return {
		projects,
		notes,
		coachingCount: coaching.length,
		toolBacklog,
		recentObstacles: recentObstacles.slice(-12).reverse(),
	};
}

export interface PaceState {
	plan: PacePlan;
	brief: string;
}

/** Today's pace plan over the harness billing config (same core the pace CLI prints). */
export function readPace(minExplore?: number): PaceState {
	const cfg = loadBillingConfig();
	const policy = {
		...cfg.policy,
		...(minExplore !== undefined && Number.isFinite(minExplore) ? { minExploreShare: minExplore } : {}),
	};
	const plan = planPace({ buckets: cfg.buckets, goals: cfg.goals, nowMs: Date.now(), policy });
	return { plan, brief: formatPaceBrief(plan) };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
	res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
	let body = "";
	for await (const chunk of req) {
		body += chunk;
		if (body.length > BODY_LIMIT) throw new Error("body too large");
	}
	return body;
}

/** Every path segment is plain: no traversal, no hidden files, no absolute or empty segments. */
function safeSegment(segment: string): boolean {
	return segment !== "" && segment !== "." && segment !== ".." && !segment.startsWith(".") && !/[\\/]/.test(segment);
}

interface ImageFeedback {
	ts: string;
	runId: string;
	spec: string;
	agent: string;
	file: string;
	note: string;
}

function appendRow(path: string, row: unknown): void {
	mkdirSync(dirname(path), { recursive: true });
	appendFileSync(path, `${JSON.stringify(row)}\n`);
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

async function handlePost(runsDir: string, pathname: string, req: IncomingMessage, res: ServerResponse) {
	const row = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
	const runId = str(row.runId);
	if (!runId || !safeSegment(runId)) return sendJson(res, 400, { error: "runId required" });
	const spec = str(row.spec);
	if (pathname === "/api/image-feedback") {
		const agent = str(row.agent);
		const file = str(row.file);
		if (!safeSegment(agent) || !safeSegment(file)) return sendJson(res, 400, { error: "agent and file required" });
		const feedback: ImageFeedback = {
			ts: new Date().toISOString(),
			runId,
			spec,
			agent,
			file,
			note: str(row.note).slice(0, NOTE_LIMIT),
		};
		appendRow(join(runsDir, "image-feedback.jsonl"), feedback);
		return sendJson(res, 200, { ok: true, feedback });
	}
	const verdict = str(row.verdict);
	if (verdict !== "accepted" && verdict !== "rejected") return sendJson(res, 400, { error: "verdict required" });
	const imageNotes: Record<string, string> = {};
	for (const [file, note] of Object.entries((row.imageNotes ?? {}) as Record<string, unknown>))
		imageNotes[file] = str(note).slice(0, NOTE_LIMIT);
	const note =
		verdict === "rejected"
			? compileRejectionNote(str(row.note), imageNotes)
			: str(row.note).trim().slice(0, NOTE_LIMIT);
	const decision: Decision & Record<string, unknown> = {
		ts: new Date().toISOString(),
		runId,
		spec,
		sha: str(row.sha),
		worktree: str(row.worktree),
		title: str(row.title),
		verdict,
		note,
		imageNotes,
	};
	appendRow(join(runsDir, "decisions.jsonl"), decision);
	return sendJson(res, 200, { ok: true, decision });
}

/** Serve runs/<runId>/evidence/<agent>/<file>, refusing anything that resolves outside runs/. */
function serveEvidence(runsDir: string, segments: string[], res: ServerResponse): void {
	if (segments.length !== 4 || !segments.every(safeSegment)) return sendJson(res, 404, { error: "not found" });
	const [, runId, agent, file] = segments as [string, string, string, string];
	const root = resolve(runsDir);
	const path = resolve(root, runId, "evidence", agent, file);
	if (!path.startsWith(root + sep)) return sendJson(res, 403, { error: "forbidden" });
	let body: Buffer;
	try {
		body = readFileSync(path);
	} catch {
		return sendJson(res, 404, { error: "not found" });
	}
	const ext = extname(file).toLowerCase();
	const type =
		ext === ".svg" ? "image/svg+xml" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : `image/${ext.slice(1)}`;
	res.writeHead(200, { "content-type": type, "content-length": body.length, "cache-control": "no-store" });
	res.end(body);
}

export async function handle(runsDir: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
	const url = new URL(req.url ?? "/", "http://127.0.0.1");
	const segments = url.pathname
		.split("/")
		.filter(Boolean)
		.map((s) => decodeURIComponent(s));
	if (req.method === "GET" && url.pathname === "/") {
		res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
		return void res.end(PAGE);
	}
	if (req.method === "GET" && url.pathname === "/api/state") return sendJson(res, 200, readState(runsDir));
	if (req.method === "GET" && url.pathname === "/api/vault") return sendJson(res, 200, readVault(runsDir));
	if (req.method === "GET" && url.pathname === "/api/pace") {
		const raw = url.searchParams.get("minExplore");
		const minExplore = raw === null ? undefined : Number.parseFloat(raw);
		return sendJson(res, 200, readPace(minExplore));
	}
	if (req.method === "GET" && segments[0] === "evidence") return serveEvidence(runsDir, segments, res);
	if (req.method === "POST" && (url.pathname === "/api/image-feedback" || url.pathname === "/api/decision")) {
		try {
			return await handlePost(runsDir, url.pathname, req, res);
		} catch (e) {
			return sendJson(res, 400, { error: (e as Error).message });
		}
	}
	sendJson(res, 404, { error: "not found" });
}

/** Start the server on loopback; port 0 picks a free port (used by tests). */
export async function startUi(runsDir: string, port = 4710) {
	const server = createServer((req, res) => void handle(runsDir, req, res));
	await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
	return { url, server };
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Command Center</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#0e1116;--panel:#161b23;--panel2:#1d242e;--line:#2a3340;--fg:#e6edf3;--dim:#8b96a5;--ok:#3fb950;--bad:#f85149;--acc:#58a6ff}
*{box-sizing:border-box}
html,body{height:100%;margin:0;overflow:hidden}
body{background:var(--bg);color:var(--fg);font:13px/1.45 ui-sans-serif,system-ui,sans-serif}
button{font:inherit;color:inherit;background:var(--panel2);border:1px solid var(--line);border-radius:6px;padding:4px 10px;cursor:pointer}
button.on{border-color:var(--acc);color:var(--acc)}
button.ok{border-color:var(--ok);color:var(--ok)}
button.bad{border-color:var(--bad);color:var(--bad)}
#app{height:100%;display:grid;grid-template-rows:auto 1fr}
header{display:flex;align-items:center;gap:14px;padding:8px 14px;border-bottom:1px solid var(--line);background:var(--panel)}
header h1{font-size:14px;margin:0;letter-spacing:.3px}
header .grow{flex:1}
#msg{color:var(--dim)}
main{min-height:0;overflow:hidden;display:grid}
main[data-tab=review]{grid-template-columns:280px 1fr 340px}
main[data-tab=mission]{grid-template-columns:1fr 1.4fr 1fr}
.pane{min-height:0;overflow:auto;border-right:1px solid var(--line)}
.pane:last-child{border-right:0}
.panehd{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:6px;padding:8px;background:var(--panel);border-bottom:1px solid var(--line)}
.panehd .grow{flex:1}
#rail .item{padding:8px 10px;border-bottom:1px solid var(--line);cursor:pointer}
#rail .item.sel{background:var(--panel2);box-shadow:inset 3px 0 0 var(--acc)}
#rail .t{font-weight:600}
#rail .m{color:var(--dim);font-size:11px;display:flex;gap:6px;flex-wrap:wrap}
.badge{border:1px solid var(--line);border-radius:10px;padding:0 6px;font-size:10px;color:var(--dim)}
.badge.ok{color:var(--ok);border-color:var(--ok)}
.badge.bad{color:var(--bad);border-color:var(--bad)}
#stage{display:grid;grid-template-rows:auto 1fr auto;min-height:0;overflow:hidden;border-right:1px solid var(--line)}
#stagebar{display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--line);color:var(--dim)}
#stagebar .grow{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#viewport{min-height:0;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#080a0d;padding:8px}
#viewport.zoom{overflow:auto;display:block}
#viewport img{max-width:100%;max-height:100%;object-fit:contain}
#viewport.zoom img{max-width:none;max-height:none;width:auto;height:auto}
#film{display:flex;gap:6px;overflow-x:auto;padding:6px 8px;border-top:1px solid var(--line);background:var(--panel)}
#film img{height:48px;width:auto;border:1px solid var(--line);border-radius:4px;cursor:pointer}
#film img.sel{border-color:var(--acc)}
#empty{color:var(--dim);align-self:center}
#insp{display:flex;flex-direction:column;gap:10px;padding:10px;min-height:0;overflow:auto}
#insp h2{font-size:13px;margin:0}
#insp .meta{color:var(--dim);font-size:11px;word-break:break-all}
label{display:block;color:var(--dim);font-size:11px;margin-bottom:3px}
textarea{width:100%;min-height:64px;resize:vertical;background:var(--panel2);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:6px;font:12px/1.4 ui-monospace,monospace}
.row{display:flex;gap:6px}
.row .grow{flex:1}
#hint{color:var(--dim);font-size:11px;margin-top:auto}
#mission .row{padding:6px 10px;border-bottom:1px solid var(--line);font-size:12px}
#mission .dim{color:var(--dim)}
#feed .ev{padding:3px 10px;border-bottom:1px solid #202833;font:11px/1.4 ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#feed .k{color:var(--acc)}
main[data-tab=vault],main[data-tab=pace]{grid-template-columns:1fr}
#vaulttab,#pacetab{display:none;min-height:0;overflow:hidden;grid-template-rows:auto minmax(0,1fr)}
#vaultbody,#pacebody{min-height:0;overflow:auto;padding:10px 14px}
#storyview{display:none;overflow:auto;padding:10px 12px;min-height:0}
#storyview h3{font-size:12px;margin:16px 0 6px;color:var(--acc);text-transform:none}
#storyview h4{font-size:12px;margin:8px 0 4px;color:var(--fg)}
#storyview ul{margin:4px 0 4px 18px;padding:0}
#storyview li{margin:1px 0}
.pill{display:inline-block;border:1px solid var(--line);border-radius:10px;padding:0 7px;margin:0 4px 4px 0;font-size:11px;color:var(--dim)}
.pill.ok{color:var(--ok);border-color:var(--ok)}
.pill.bad{color:var(--bad);border-color:var(--bad)}
.pill.acc{color:var(--acc);border-color:var(--acc)}
.pill.dark{color:var(--dim);border-style:dashed}
.card{border:1px solid var(--line);border-radius:8px;padding:8px 10px;background:var(--panel);margin:8px 0}
.muted{color:var(--dim);font-size:11px}
.thumbs{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}
.thumb{width:160px;border:1px solid var(--line);border-radius:6px;overflow:hidden;cursor:pointer;background:var(--panel2)}
.thumb img{display:block;width:100%;height:90px;object-fit:cover;background:#080a0d}
.thumb .cap{font-size:10px;color:var(--dim);padding:3px 5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.thumb .warn{color:var(--bad);padding:0 5px 4px}
.finding{border-left:3px solid var(--bad);padding:4px 8px;margin:8px 0;background:var(--panel)}
.finding .k{color:var(--dim);font-size:11px;text-transform:uppercase;letter-spacing:.4px}
#vaultbody h3,#pacebody h3{font-size:12px;margin:14px 0 6px;color:var(--acc)}
table{border-collapse:collapse;width:100%;font-size:12px}
th,td{border:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}
th{background:var(--panel2);color:var(--dim);font-weight:600}
tr.note{cursor:pointer}
tr.note.sel td{background:var(--panel2);box-shadow:inset 3px 0 0 var(--acc)}
td.hit{color:var(--ok);text-align:center}
td.dark{color:var(--dim);text-align:center}
.vcards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px}
.vcard{border:1px solid var(--line);border-radius:8px;padding:8px 10px;background:var(--panel);min-height:56px}
.vcard h4{margin:0 0 4px;font-size:12px;color:var(--acc)}
pre.brief{white-space:pre-wrap;font:11px/1.5 ui-monospace,monospace;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px;margin:8px 0}
</style></head>
<body><div id="app">
<header><h1>Command Center</h1>
<button id="tab-review" class="on">Review Queue</button><button id="tab-mission">Mission Control</button><button id="tab-vault">HTSM Vault</button><button id="tab-pace">Pace & Wave</button>
<span class="grow"></span><span id="msg"></span></header>
<main id="main" data-tab="review">
<section id="queue" class="pane">
<div class="panehd"><button data-pill="visual" class="on">Visual</button><button data-pill="all">All</button><button data-pill="backend">Backend</button><span class="grow"></span><button id="view-story">Story</button><button id="view-visual" class="on">Visuals</button><span id="qcount" class="dim"></span></div>
<div id="rail"></div>
</section>
<section id="stage">
<div id="stagebar"><span id="fname"></span><span class="grow"></span><button id="zoomb" class="on">Fit</button></div>
<div id="viewport"><div id="empty">No image for this item</div></div>
<div id="film"></div>
<div id="storyview"></div>
</section>
<section id="insp">
<h2 id="ititle"></h2><div class="meta" id="imeta"></div>
<div><label id="ilabel">Note for this image</label><textarea id="inote"></textarea></div>
<div class="row"><button id="send">Save image feedback</button></div>
<div><label>Overall note to the swarm</label><textarea id="onote"></textarea></div>
<div class="row"><button id="accept" class="ok grow">Accept (A)</button><button id="reject" class="bad grow">Reject (R)</button></div>
<div id="hint">↑/↓ queue · ←/→ image · Z zoom · A accept · R reject</div>
</section>
<section id="mission-runs" class="pane"><div class="panehd"><span>Recent runs</span></div><div id="runs"></div></section>
<section id="mission-feed" class="pane"><div class="panehd"><span id="feedhd">Live trace</span></div><div id="feed"></div></section>
<section id="mission-decisions" class="pane"><div class="panehd"><span>Decisions</span></div><div id="decisions"></div></section>
<section id="vaulttab"><div class="panehd"><span>HTSM Vault</span><span class="grow"></span><span id="vaultcount" class="dim"></span></div><div id="vaultbody"></div></section>
<section id="pacetab"><div class="panehd"><span>Pace & Wave</span><span class="grow"></span><button id="pace-refresh">Refresh</button></div><div id="pacebody"></div></section>
</main></div>
<script>
var state={queue:[],runs:[],decisions:[],trace:{events:[]}};
var vault={projects:[],notes:[],coachingCount:0,toolBacklog:[],recentObstacles:[]};
var pace={plan:null,brief:""};
var SFDPOT=["Structure","Function","Data","Interfaces","Platform","Operations","Time"];
var tab="review",pill="visual",sel=0,img=0,zoom="fit",storyOpen=false,vaultProj="all",vaultSel=null;
var drafts={};
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function draftsOf(it){if(!drafts[it.id])drafts[it.id]={overall:"",images:{}};return drafts[it.id]}
function filtered(){return state.queue.filter(function(it){return pill==="all"||(pill==="visual"?it.images.length>0:it.images.length===0)})}
function current(){return filtered()[sel]}
function msg(t){document.getElementById("msg").textContent=t}
function refresh(){return fetch("/api/state").then(function(r){return r.json()}).then(function(s){state=s;render()}).catch(function(e){msg("offline: "+e.message)})}
function render(){renderTabs();renderRail();renderStage();renderInspector();renderMission();
if(tab==="vault")renderVault();if(tab==="pace")renderPace()}
function setDisp(id,on){var el=document.getElementById(id);if(!el)return;
if(!on){el.style.display="none";return}
el.style.display=(id==="vaulttab"||id==="pacetab")?"grid":""}
function renderTabs(){document.getElementById("main").dataset.tab=tab;
document.getElementById("tab-review").className=tab==="review"?"on":"";
document.getElementById("tab-mission").className=tab==="mission"?"on":"";
document.getElementById("tab-vault").className=tab==="vault"?"on":"";
document.getElementById("tab-pace").className=tab==="pace"?"on":"";
setDisp("queue",tab==="review");setDisp("stage",tab==="review");setDisp("insp",tab==="review");
setDisp("mission-runs",tab==="mission");setDisp("mission-feed",tab==="mission");setDisp("mission-decisions",tab==="mission");
setDisp("vaulttab",tab==="vault");setDisp("pacetab",tab==="pace")}
function renderModeButtons(){
document.getElementById("view-story").className=storyOpen?"on":"";
document.getElementById("view-visual").className=storyOpen?"":"on"}
function renderRail(){var list=filtered();if(sel>=list.length)sel=Math.max(0,list.length-1);
document.getElementById("qcount").textContent=list.length+" items";
var rail=document.getElementById("rail");rail.innerHTML="";
list.forEach(function(it,i){
var d=document.createElement("div");d.className="item"+(i===sel?" sel":"");
var badge=it.state==="pending"?"pending":it.state;
d.innerHTML='<div class="t">'+esc(it.title)+'</div><div class="m"><span>'+esc(it.spec)+'</span>'+
'<span class="badge'+(it.state==="accepted"?" ok":it.state==="rejected"?" bad":"")+'">'+badge+'</span>'+
'<span class="badge">'+it.images.length+' img</span><span>'+esc(it.runId.slice(0,19))+'</span></div>';
d.onclick=function(){sel=i;img=0;render()};rail.appendChild(d)})}
function srcOf(it,im){var x=it.images[im];return x?"/evidence/"+encodeURIComponent(it.runId)+"/"+encodeURIComponent(x.agent)+"/"+encodeURIComponent(x.file):""}
function renderStage(){renderModeButtons();var it=current(),sv=document.getElementById("storyview");
var story=storyOpen&&!!it;
sv.style.display=story||(storyOpen&&!it)?"block":"none";
document.getElementById("stagebar").style.display=story||(storyOpen&&!it)?"none":"";
document.getElementById("viewport").style.display=story||(storyOpen&&!it)?"none":"";
document.getElementById("film").style.display=story||(storyOpen&&!it)?"none":"";
if(storyOpen&&!it){sv.innerHTML='<div class="muted">Nothing to review</div>';return}
if(story){sv.innerHTML=storyHtml(it);wireThumbs();return}
var vp=document.getElementById("viewport"),film=document.getElementById("film");
vp.className=zoom==="fit"?"":"zoom";document.getElementById("zoomb").className=zoom==="fit"?"on":"";
document.getElementById("zoomb").textContent=zoom==="fit"?"Fit":"100%";
if(!it||!it.images.length){vp.innerHTML='<div id="empty">No image for this item</div>';film.innerHTML="";document.getElementById("fname").textContent="";return}
if(img>=it.images.length)img=0;
var im=it.images[img];document.getElementById("fname").textContent=im.agent+"/"+im.file;
vp.innerHTML='<img alt="'+esc(im.file)+'" src="'+srcOf(it,img)+'">';film.innerHTML="";
it.images.forEach(function(x,j){var t=document.createElement("img");t.src=srcOf(it,j);t.alt=x.file;if(j===img)t.className="sel";
t.onclick=function(){img=j;renderStage();renderInspector()};film.appendChild(t)})}
function renderInspector(){var it=current();
document.getElementById("ititle").textContent=it?it.title:"Nothing to review";
document.getElementById("imeta").textContent=it?[it.runId,it.spec,it.sha||"",it.mode||"",it.state].filter(Boolean).join(" · "):"";
var d=it?draftsOf(it):{overall:"",images:{}};
document.getElementById("inote").value=it&&it.images[img]?(d.images[it.images[img].file]||""):"";
document.getElementById("inote").disabled=!it||!it.images.length;
document.getElementById("ilabel").textContent=it&&it.images[img]?"Note for "+it.images[img].file:"Note for this image";
document.getElementById("onote").value=d.overall;
document.getElementById("send").disabled=!it||!it.images.length}
function renderMission(){var runs=document.getElementById("runs");runs.innerHTML=state.runs.map(function(r){
return '<div class="row"><div>'+esc(r.runId)+'</div><div class="dim">'+esc((r.mode||"?")+" · "+esc(r.reason)+" · $"+(r.costUsd||0).toFixed(3)+" · "+Math.round((r.durationMs||0)/1000)+"s · "+r.specs.length+" specs")+'</div></div>'}).join("")||'<div class="row dim">No runs yet</div>';
document.getElementById("decisions").innerHTML=state.decisions.slice(-40).reverse().map(function(d){
return '<div class="row"><div>'+esc(d.runId)+" : "+esc(d.spec||"(all)")+' <span class="badge '+(d.verdict==="accepted"?"ok":"bad")+'">'+esc(d.verdict)+'</span></div><div class="dim">'+esc(d.note||"")+'</div></div>'}).join("")||'<div class="row dim">No decisions yet</div>';
document.getElementById("feedhd").textContent="Live trace · "+esc(state.trace.runId||"no run");
document.getElementById("feed").innerHTML=state.trace.events.slice().reverse().map(function(e){
var parts=[];Object.keys(e).forEach(function(k){if(k!=="kind"&&k!=="t")parts.push(k+"="+e[k])});
return '<div class="ev"><span class="k">'+esc(e.kind)+'</span> '+esc(parts.join(" "))+'</div>'}).join("")||'<div class="ev">No trace events</div>'}
function listHtml(items){if(!items||!items.length)return '<div class="muted">none recorded</div>';
return '<ul>'+items.map(function(x){return '<li>'+esc(x)+'</li>'}).join("")+'</ul>'}
function pills(items,cls){if(!items||!items.length)return '<span class="muted">none</span>';
return items.map(function(x){return '<span class="pill '+cls+'">'+esc(x)+'</span>'}).join("")}
function thumbsHtml(it){var imgs=it.images||[];
if(!imgs.length)return '<div class="muted">No visual evidence captured for this run.</div>';
return '<div class="thumbs">'+imgs.map(function(im,j){
var m=(it.evidenceMeta||{})[im.agent+"/"+im.file]||{};
var kb=Math.round((m.bytes||0)/1024);
var cap=m.purpose||("No manifest purpose ("+kb+" KB)");
var warn=m.suspectBlank?'<div class="warn">&lt; 8 KB — suspect blank</div>':'';
return '<div class="thumb" data-thumb="'+j+'" title="'+esc(cap)+'"><img alt="'+esc(im.file)+'" src="'+esc(srcOf(it,j))+'"><div class="cap">'+esc(cap)+'</div>'+warn+'</div>'}).join("")+'</div>'}
function wireThumbs(){var els=document.getElementById("storyview").querySelectorAll("[data-thumb]");
for(var i=0;i<els.length;i++){(function(el){el.onclick=function(){img=Number(el.getAttribute("data-thumb"));
storyOpen=false;renderStage();renderInspector()}})(els[i])}}
function findingHtml(f){return '<div class="finding"><div class="k">Finding · '+esc(f.agent||"agent")+'</div>'+
'<div><b>Problem:</b> '+esc(f.problem)+'</div>'+
(f.example?'<div><b>Example:</b> '+esc(f.example)+'</div>':"")+
(f.oracle?'<div><b>Oracle:</b> '+esc(f.oracle)+'</div>':"")+'</div>'}
function debriefHtml(it){var d=it.debrief;if(!d||!d.length)return "";
return '<h3>PROOF Debrief</h3>'+d.map(function(r){
var tel=r.telemetry||{};
var h='<div class="card"><h4>'+esc(r.tester||"tester")+'</h4>';
h+='<div>'+pills(["T "+tel.tPct+"%","B "+tel.bPct+"%","S "+tel.sPct+"%","bash "+(tel.bashRuns||0),"probes "+(tel.probeWrites||0),"findings "+(tel.findings||0)],"")+'</div>';
if(r.past)h+='<div class="muted">'+esc(r.past)+'</div>';
var cf=r.challengedFindings||[];
if(cf.length)h+='<h4>Findings challenged</h4><ul>'+cf.map(function(c){
var cls=c.verdict==="proven"?"ok":(c.verdict==="duplicate"?"dark":"bad");
return '<li><span class="pill '+cls+'">'+esc(c.verdict)+'</span> '+esc(c.finding)+(c.challenge?'<div class="muted">'+esc(c.challenge)+'</div>':"")+'</li>'}).join("")+'</ul>';
var ob=r.obstacles||[];
if(ob.length)h+='<h4>Obstacles</h4>'+listHtml(ob.map(function(o){return (o.kind?o.kind+": ":"")+o.obstacle+(o.impact?" — "+o.impact:"")}));
var tr=r.toolRequests||[];
if(tr.length)h+='<h4>Tools that would have helped</h4>'+listHtml(tr.map(function(t){return t.tool+" — "+t.why}));
var ls=r.lessonsLearned||[];
if(ls.length)h+='<h4>Lessons learned</h4>'+listHtml(ls);
var ol=r.outlook||[];
if(ol.length)h+='<h4>Next charters</h4>'+listHtml(ol.map(function(o){return o.title+" ["+(o.sfdpotDimension||"")+" / "+(o.hiccupsLens||"")+"] — "+o.charter}));
if(r.coachingNote)h+='<h4>Coaching</h4><div>'+esc(r.coachingNote)+'</div>';
var w=tel.warnings||[];
if(w.length)h+='<h4>Testability warnings</h4>'+listHtml(w);
return h+'</div>'}).join("")}
function storyHtml(it){
var head='<div class="meta">'+esc([it.runId,it.spec,it.sha||"",it.state].filter(Boolean).join(" · "))+'</div>';
var s=(it.story&&it.story.story)||null;
if(!s){var fs=it.findings||[];
var fallback=fs.length?fs.map(findingHtml).join(""):'<div class="muted">No Testing Story or findings recorded for this run yet.</div>';
return head+'<h3>Findings (uncut)</h3>'+fallback}
var p=s.howIsTheProduct||{},t=s.howIsTheTesting||{},k=s.howDoWeKnow||{};
var h=head;
h+='<div class="card"><h4>Status</h4><span class="pill acc">'+esc(it.story.status||"unknown")+'</span>'+(it.story.subsystemTitle?'<span class="pill">'+esc(it.story.subsystemTitle)+'</span>':"")+(it.story.project?'<span class="pill">'+esc(it.story.project)+'</span>':"")+'</div>';
h+="<h3>1. How's the product?</h3><div>"+esc(p.summary)+"</div>";
h+='<div class="card"><h4>Working</h4>'+listHtml(p.working)+'<h4>Open Risks</h4>'+listHtml(p.openRisks);
if(p.changedThisRun&&p.changedThisRun.length)h+='<h4>Changed this run</h4>'+listHtml(p.changedThisRun);
h+='</div>';
h+="<h3>2. How's the testing?</h3><div>"+esc(t.summary)+"</div>";
h+='<div class="card"><h4>Depth</h4><span class="pill acc">'+esc(t.depth||"unknown")+'</span>';
if(t.tbs)h+='<span class="pill">T '+t.tbs.tPct+'% · B '+t.tbs.bPct+'% · S '+t.tbs.sPct+'%</span>';
h+='<h4>SFDPOT covered</h4>'+pills(t.sfdpotCovered,"ok")+'<h4>SFDPOT dark</h4>'+pills(t.sfdpotDark,"dark");
if(t.hiccupsCovered&&t.hiccupsCovered.length)h+='<h4>FEW HICCUPS covered</h4>'+pills(t.hiccupsCovered,"ok");
if(t.hiccupsBlindSpots&&t.hiccupsBlindSpots.length)h+='<h4>FEW HICCUPS blind spots</h4>'+pills(t.hiccupsBlindSpots,"dark");
if(t.obstacles&&t.obstacles.length)h+='<h4>Obstacles</h4>'+listHtml(t.obstacles);
h+='</div>';
h+="<h3>3. How do we know?</h3><div>"+esc(k.summary)+"</div>";
h+='<div class="card"><h4>Proven live</h4>'+listHtml(k.provenClaims)+'<h4>Unverified</h4>'+listHtml(k.unverifiedClaims)+'</div>';
h+='<h3>Visual evidence</h3>'+thumbsHtml(it);
h+=debriefHtml(it);
return h}
function fetchVault(){return fetch("/api/vault").then(function(r){return r.json()}).then(function(v){vault=v;renderVault()}).catch(function(e){msg("vault offline: "+e.message)})}
function vaultNotes(){return (vault.notes||[]).filter(function(n){return vaultProj==="all"||n.project===vaultProj})}
function noteDetailHtml(n){
var st=(n.story&&n.story.howIsTheTesting)||{},p=(n.story&&n.story.howIsTheProduct)||{},k=(n.story&&n.story.howDoWeKnow)||{};
var h='<h3>'+esc(n.title)+'</h3><div class="muted">'+esc(n.project+" · "+(n.updatedAt||"")+" · "+(n.lastTestedSha||"no sha"))+'</div>';
h+="<h3>1. How's the product?</h3><div>"+esc(p.summary||"")+'</div><div class="card"><h4>Working</h4>'+listHtml(p.working)+'<h4>Open risks</h4>'+listHtml(p.openRisks)+'</div>';
h+="<h3>2. How's the testing?</h3><div>"+esc(st.summary||"")+'</div><div class="card"><h4>Depth</h4><span class="pill acc">'+esc(st.depth||"?")+'</span>';
if(st.tbs)h+='<span class="pill">T '+st.tbs.tPct+'% · B '+st.tbs.bPct+'% · S '+st.tbs.sPct+'%</span>';
h+='<h4>Covered</h4>'+pills(st.sfdpotCovered,"ok")+'<h4>Dark</h4>'+pills(st.sfdpotDark,"dark");
if(st.obstacles&&st.obstacles.length)h+='<h4>Obstacles</h4>'+listHtml(st.obstacles);
h+='</div>';
h+="<h3>3. How do we know?</h3><div>"+esc(k.summary||"")+'</div><div class="card"><h4>Proven live</h4>'+listHtml(k.provenClaims)+'<h4>Unverified</h4>'+listHtml(k.unverifiedClaims)+'</div>';
h+='<h3>Risk Ledger</h3>';
var risks=n.openRisks||[];
["open","watching","resolved"].forEach(function(state){
var group=risks.filter(function(r){return r.status===state});
h+='<div class="card"><h4>'+state.charAt(0).toUpperCase()+state.slice(1)+' ('+group.length+')</h4>'+(group.length?group.map(function(r){return '<div><b>'+esc(r.id)+'</b> '+esc(r.risk)+(r.oracle?' <span class="muted">'+esc(r.oracle)+'</span>':"")+'</div>'}).join(""):'<div class="muted">none</div>')+'</div>'});
h+='<h3>Quality Criteria</h3><div class="vcards">'+(Object.keys(n.qualityCriteria||{}).map(function(key){return '<div class="vcard"><h4>'+esc(key)+'</h4>'+esc(n.qualityCriteria[key])+'</div>'}).join("")||'<div class="muted">none recorded</div>')+'</div>';
h+='<h3>SFDPOT Product Elements</h3><div class="vcards">';
h+=SFDPOT.map(function(d){var facts=(n.sfdpot&&n.sfdpot[d])||[];return '<div class="vcard"><h4>'+esc(d)+'</h4>'+(facts.length?facts.map(function(f){return '<div>'+esc(f)+'</div>'}).join(""):'<div class="muted">Not yet modelled — dark area</div>')+'</div>'}).join("");
h+='</div>';
return h}
function renderVault(){
var body=document.getElementById("vaultbody");if(!body)return;
document.getElementById("vaultcount").textContent=(vault.notes||[]).length+" subsystems · "+vault.coachingCount+" coaching entries";
var notes=vaultNotes();
if(vaultSel&&!notes.some(function(n){return n.project+"/"+n.id===vaultSel}))vaultSel=notes.length?notes[0].project+"/"+notes[0].id:null;
var h='<div id="vprojects"><button class="'+(vaultProj==="all"?"on":"")+'" data-vproj="all">All projects</button>'+(vault.projects||[]).map(function(p){return '<button class="'+(vaultProj===p?"on":"")+'" data-vproj="'+esc(p)+'">'+esc(p)+'</button>'}).join("")+'</div>';
h+='<h3>SFDPOT Coverage Heatmap</h3>';
if(!notes.length){h+='<div class="muted">No modelled subsystems yet — run the RST gardener after an explore session.</div>'}
else{h+='<table><thead><tr><th>Subsystem</th><th>Status</th><th>Depth</th><th>Open</th>'+SFDPOT.map(function(d){return '<th>'+esc(d.slice(0,3))+'</th>'}).join("")+'<th>Sessions</th></tr></thead><tbody>';
h+=notes.map(function(n){
var st=(n.story&&n.story.howIsTheTesting)||{};
var covered=st.sfdpotCovered||[];
var key=n.project+"/"+n.id;
var open=(n.openRisks||[]).filter(function(r){return r.status!=="resolved"}).length;
return '<tr class="note'+(key===vaultSel?" sel":"")+'" data-note="'+esc(key)+'"><td>'+esc(n.title)+'<div class="muted">'+esc(n.project+" · "+(n.lastTestedSha||"no sha"))+'</div></td><td>'+esc(n.status||"unknown")+'</td><td>'+esc(st.depth||"?")+'</td><td>'+open+'</td>'+SFDPOT.map(function(d){return covered.indexOf(d)>=0?'<td class="hit">●</td>':'<td class="dark">○</td>'}).join("")+'<td>'+((n.sessions||[]).length)+'</td></tr>'}).join("")+'</tbody></table>'}
var sel=null;
for(var i=0;i<notes.length;i++){if(notes[i].project+"/"+notes[i].id===vaultSel){sel=notes[i];break}}
if(sel)h+=noteDetailHtml(sel);
h+='<h3>Coaching Tool & Testability Backlog</h3>';
h+='<h4>Requested tools</h4>'+listHtml((vault.toolBacklog||[]).map(function(t){return t.tool+" — "+t.why+(t.payoff?" (payoff: "+t.payoff+")":"")+" ["+t.tester+"]"}));
h+='<h4>Recent obstacles</h4>'+listHtml((vault.recentObstacles||[]).map(function(o){return "["+o.kind+"] "+o.obstacle+(o.impact?" — "+o.impact:"")+" ["+o.tester+"]"}));
body.innerHTML=h;
document.querySelectorAll("[data-vproj]").forEach(function(b){b.onclick=function(){vaultProj=b.getAttribute("data-vproj");vaultSel=null;renderVault()}});
document.querySelectorAll("[data-note]").forEach(function(row){row.onclick=function(){vaultSel=row.getAttribute("data-note");renderVault()}})}
function fetchPace(){return fetch("/api/pace").then(function(r){return r.json()}).then(function(p){pace=p;renderPace()}).catch(function(e){msg("pace offline: "+e.message)})}
function money(v){return "€"+Number(v||0).toFixed(2)}
function renderPace(){
var body=document.getElementById("pacebody");if(!body)return;
var plan=pace.plan;
if(!plan){body.innerHTML='<div class="muted">Loading pace plan…</div>';return}
var h="";
var ab=plan.activeBucket;
if(ab)h+='<div class="card"><h4>Active billing bucket</h4><div><b>'+esc(ab.bucket.label)+'</b> <span class="pill acc">'+esc(ab.bucket.backend+"/"+ab.bucket.billing)+'</span></div><div class="muted">'+money(ab.remainingEur)+' remaining over '+ab.daysLeft+' day(s) → target '+money(plan.dailyBudgetEur)+'/day · planned '+money(plan.plannedEur)+' · exploration '+Math.round((plan.exploreShare||0)*100)+'%</div></div>';
else h+='<div class="card muted">No enabled billing bucket has remaining allowance.</div>';
h+='<h3>Discipline mix</h3><div>'+pills(Object.keys(plan.byKind||{}).map(function(key){return key+" "+money(plan.byKind[key])}),"")+'</div>';
h+="<h3>Today's Wave</h3>";
var picked=plan.picked||[];
h+=picked.map(function(item){
var tag=[item.activity.size,item.activity.kind,item.project,item.activity.frame,item.activity.sphere].filter(Boolean).join(" · ");
var meta=[];
if(item.planRef)meta.push("plan: "+item.planRef);
if(item.scope)meta.push("scope: "+item.scope);
if(item.activity.oracles&&item.activity.oracles.length)meta.push("oracles: "+item.activity.oracles.join(", "));
return '<div class="card"><div><span class="pill acc">'+esc(tag)+'</span> '+(item.count>1?"×"+item.count+" ":"")+'<b>'+esc(item.activity.title)+'</b> <span class="muted">'+money(item.totalEur)+'</span></div>'+(meta.length?'<div class="muted">'+esc(meta.join(" | "))+'</div>':"")+'</div>'}).join("")||'<div class="muted">No activities fit the daily budget.</div>';
h+='<h3>Brief</h3><pre class="brief">'+esc(pace.brief||"")+'</pre>';
body.innerHTML=h}
function post(path,body){
return fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||r.status);return j})})}
function decide(verdict){var it=current();if(!it)return;var d=draftsOf(it);
post("/api/decision",{runId:it.runId,spec:it.spec,sha:it.sha,worktree:it.worktree,title:it.title,verdict:verdict,note:d.overall,imageNotes:d.images})
.then(function(){msg(verdict+" "+it.spec);delete drafts[it.id];return refresh()}).catch(function(e){msg("error: "+e.message)})}
function sendFeedback(){var it=current();if(!it||!it.images[img])return;var im=it.images[img];
post("/api/image-feedback",{runId:it.runId,spec:it.spec,agent:im.agent,file:im.file,note:draftsOf(it).images[im.file]||""})
.then(function(){msg("feedback saved for "+im.file)}).catch(function(e){msg("error: "+e.message)})}
function move(d){var n=filtered().length;if(!n)return;sel=(sel+d+n)%n;img=0;render()}
document.getElementById("inote").oninput=function(e){var it=current();if(it&&it.images[img])draftsOf(it).images[it.images[img].file]=e.target.value};
document.getElementById("onote").oninput=function(e){var it=current();if(it)draftsOf(it).overall=e.target.value};
document.getElementById("send").onclick=sendFeedback;
document.getElementById("accept").onclick=function(){decide("accepted")};
document.getElementById("reject").onclick=function(){decide("rejected")};
document.getElementById("zoomb").onclick=function(){zoom=zoom==="fit"?"100":"fit";renderStage()};
document.querySelectorAll("[data-pill]").forEach(function(b){b.onclick=function(){pill=b.dataset.pill;sel=0;img=0;
document.querySelectorAll("[data-pill]").forEach(function(x){x.className=x.dataset.pill===pill?"on":""});render()}});
document.getElementById("tab-review").onclick=function(){tab="review";render()};
document.getElementById("tab-mission").onclick=function(){tab="mission";render()};
document.getElementById("tab-vault").onclick=function(){tab="vault";render();fetchVault()};
document.getElementById("tab-pace").onclick=function(){tab="pace";render();fetchPace()};
document.getElementById("view-story").onclick=function(){storyOpen=true;renderStage()};
document.getElementById("view-visual").onclick=function(){storyOpen=false;renderStage()};
document.getElementById("pace-refresh").onclick=function(){fetchPace()};
document.addEventListener("keydown",function(e){
if(/input|textarea/i.test(e.target.tagName))return;
if(e.key==="ArrowUp"){move(-1);e.preventDefault()}
else if(e.key==="ArrowDown"){move(1);e.preventDefault()}
else if(e.key==="ArrowLeft"||e.key==="ArrowRight"){var it=current();if(!it||!it.images.length)return;
img=(img+(e.key==="ArrowLeft"?-1:1)+it.images.length)%it.images.length;renderStage();renderInspector();e.preventDefault()}
else if(e.key==="z"||e.key==="Z"){zoom=zoom==="fit"?"100":"fit";renderStage()}
else if(e.key==="s"||e.key==="S"){storyOpen=!storyOpen;renderStage()}
else if(e.key==="a"||e.key==="A"){decide("accepted")}
else if(e.key==="r"||e.key==="R"){decide("rejected")}});
refresh();
fetchVault();
fetchPace();
setInterval(function(){var a=document.activeElement;
if(a&&/input|textarea/i.test(a.tagName))return;refresh()},4000);
</script></body></html>`;

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	const port = Number(process.argv[2] ?? 4710) || 4710;
	const runsDir = resolve(process.env.RUNS_DIR ?? "runs");
	if (!existsSync(runsDir))
		console.log(`(no runs at ${runsDir}; set RUNS_DIR to point at an existing runs/ directory)`);
	startUi(runsDir, port).then(({ url }) => console.log(`Command Center on ${url} (runs: ${runsDir})`));
}

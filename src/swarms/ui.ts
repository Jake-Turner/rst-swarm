/**
 * The Notice Board & Live Territory Map (docs/decision-loop.md §4–§5): news is read, not cleared.
 * Zero-dependency Node server: `node src/swarms/ui.ts [port]` (default 4710).
 *
 *  GET  /                          single screen: Shipping Runway, SVG Territory Map, Front-Page Notice Board, Vault, Pace
 *  GET  /api/state                 runs, the review queue (core/review-queue.ts) + story/debrief/findings/evidenceMeta, decisions, trace tail
 *  GET  /api/vault                 living HTSM Vault notes (vault/<project>/product-elements/*.json) + coaching backlog
 *  GET  /api/territory-map         deterministic TerritoryGraph (core/territory-map.ts) from vault/ + queue-state.json + the runway
 *  GET  /api/pace                  today's pace plan + brief (core/budget-pace.ts over the billing config)
 *  GET  /evidence/<runId>/<agent>/<file>   safe static serving from runs/<runId>/evidence/<agent>/<file>
 *  POST /api/image-feedback        append {ts, runId, spec, agent, file, note} to runs/image-feedback.jsonl
 *  POST /api/decision              append {ts, runId, spec, sha, worktree, title, verdict, note, imageNotes}
 *  POST /api/decision/knot         append a knotted deferral to vault/<project>/decisions.jsonl
 *  POST /api/decision/refute       append an oracle calibration to vault/<project>/calibrations.jsonl
 *
 * The map and queue logic are pure core; this file only reads runs/, vault/, queue-state.json and appends rows.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBillingConfig } from "../adapters/fs/billing-config.ts";
import { formatPaceBrief, type PacePlan, planPace } from "../core/budget-pace.ts";
import { buildNote, type NoteKind, validateNote } from "../core/decision-notes.ts";
import { inferProjectFromText, type ProductElementNote } from "../core/htsm-vault.ts";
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
import {
	buildTerritoryGraph,
	canonicalSubsystemId,
	canonicalSubsystemTitle,
	type ScoutInput,
	type SpecFold,
	type TerritoryGraph,
} from "../core/territory-map.ts";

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

/** The canonical map area an item belongs to, so a headline and a node always agree. */
export interface AreaRef {
	project: string;
	id: string;
	title: string;
}

/** A queue item enriched with whatever RST story, debrief, findings and evidence metadata the run left behind. */
export interface UiReviewItem extends ReviewItem {
	story?: Record<string, unknown>;
	debrief?: Record<string, unknown>[];
	findings?: Finding[];
	evidenceMeta?: Record<string, EvidenceMeta>;
	/** Set by readState(); folded with the same rules the Territory Map uses. */
	area?: AreaRef;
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

/** Attach the run-level RST material the Notice Board renders alongside each spec. */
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
	const project = (typeof story?.project === "string" && story.project) || inferProjectFromText(undefined, item.spec);
	const name = (story?.subsystemTitle as string) || item.title || item.spec;
	enriched.area = { project, id: canonicalSubsystemId(project, name), title: canonicalSubsystemTitle(project, name) };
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

/** One worker as queue-state.json records it; only the live ones become scouts. */
interface QueueStateWorker {
	worker?: string;
	id?: string;
	spec?: string;
	title?: string;
	project?: string;
	activity?: string;
	startedAt?: string;
	status?: string;
}

/** queue-state.json as the swarm writes it: either a bare array or `{ workers }`. */
function readQueueState(runsDir: string): QueueStateWorker[] {
	const raw = readJsonFile<unknown>(join(runsDir, "queue-state.json"));
	const list = Array.isArray(raw) ? raw : ((raw as { workers?: unknown })?.workers ?? []);
	return Array.isArray(list) ? (list.filter((w) => w && typeof w === "object") as QueueStateWorker[]) : [];
}

/** A worker is live unless it explicitly says it is not. */
function isLive(worker: QueueStateWorker): boolean {
	return !/^(done|idle|stopped|closed|failed)$/i.test(worker.status ?? "");
}

/** A ship ticket is on the runway only when it is verified or still moving. */
function onRunway(state: string): boolean {
	return (
		state === "verified" ||
		state === "queued" ||
		state === "merging" ||
		state === "mr_pipeline" ||
		state === "verifying"
	);
}

/** Each project's ShipPort `list()`, injected so tests never touch git or the network. */
export type RunwayReader = (project: string) => Promise<{ id: string; branch: string; sha?: string; state: string }[]>;

/**
 * The Territory Map's inputs: vault notes, queue-state.json, the two append-only decision logs and
 * whatever the ShipPorts report. Anything unreadable simply contributes nothing.
 */
export async function readTerritoryMap(
	runsDir: string,
	readRunway: RunwayReader = async () => [],
	vaultDir = resolveVaultDir(runsDir),
	nowMs = Date.now(),
): Promise<TerritoryGraph> {
	const vault = readVault(runsDir, vaultDir);
	const queue = readQueueState(runsDir);
	const specs: SpecFold[] = queue
		.filter((w) => w.project || w.spec)
		.map((w) => ({ project: w.project ?? "", spec: w.spec ?? w.title ?? "" }));
	const scouts: ScoutInput[] = queue.filter(isLive).map((w) => ({
		worker: w.worker ?? w.id ?? "worker",
		activity: w.activity ?? w.title ?? "",
		project: w.project ?? "",
		spec: w.spec ?? w.title ?? "",
		...(w.startedAt ? { startedAt: w.startedAt } : {}),
	}));
	const notes = vault.projects.flatMap((project) => {
		const rows = readJsonl<Record<string, unknown>>(join(vaultDir, project, "decisions.jsonl"));
		const calibrations = readJsonl<Record<string, unknown>>(join(vaultDir, project, "calibrations.jsonl"));
		return { project, rows, calibrations };
	});
	const runway: TerritoryGraph["projects"][number]["runway"] = [];
	for (const project of vault.projects) {
		try {
			for (const ticket of await readRunway(project)) {
				if (onRunway(ticket.state)) runway.push({ ...ticket, id: ticket.id || `${project}-${ticket.branch}` });
			}
		} catch {
			// a project with no working ShipPort simply has no runway
		}
	}
	return buildTerritoryGraph({
		notes: vault.notes,
		specs,
		scouts,
		decisions: notes.flatMap((n) => n.rows.map((r) => ({ project: n.project, ...(r as object) }))),
		calibrations: notes.flatMap((n) => n.calibrations.map((r) => ({ project: n.project, ...(r as object) }))),
		runway,
		nowMs,
	});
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

/** `Knot / Defer…` and `Refute oracle…`: one append-only row in the project's Vault. */
function handleDecisionNote(
	vaultDir: string,
	pathname: string,
	row: Record<string, unknown>,
	res: ServerResponse,
): void {
	const kind: NoteKind = pathname === "/api/decision/knot" ? "knot" : "refute";
	const errors = validateNote(kind, row);
	if (errors.length > 0) return sendJson(res, 400, { error: errors.join("; ") });
	const project = str(row.project).toLowerCase();
	if (
		!safeSegment(project) ||
		!safeSegment(str(row.subsystem)) ||
		!safeSegment(str(row.subsystem).replace(/\s+/g, "-"))
	)
		return sendJson(res, 400, { error: "project and subsystem must be plain path segments" });
	const path = join(vaultDir, project, kind === "knot" ? "decisions.jsonl" : "calibrations.jsonl");
	const taken = new Set(readJsonl<{ id?: string }>(path).map((r) => r.id ?? ""));
	const note = buildNote(kind, row, new Date().toISOString(), taken);
	appendRow(path, note);
	return sendJson(res, 200, { ok: true, note });
}

async function handlePost(runsDir: string, pathname: string, req: IncomingMessage, res: ServerResponse) {
	const row = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
	if (pathname === "/api/decision/knot" || pathname === "/api/decision/refute")
		return handleDecisionNote(resolveVaultDir(runsDir), pathname, row, res);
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

export interface UiOptions {
	/** Injected ShipPort reader; defaults to none, so the stock UI shows a runway only for local tickets. */
	readRunway?: RunwayReader;
}

export async function handle(
	runsDir: string,
	req: IncomingMessage,
	res: ServerResponse,
	options: UiOptions = {},
): Promise<void> {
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
	if (req.method === "GET" && url.pathname === "/api/territory-map")
		return sendJson(res, 200, await readTerritoryMap(runsDir, options.readRunway));
	if (req.method === "GET" && url.pathname === "/api/pace") {
		const raw = url.searchParams.get("minExplore");
		const minExplore = raw === null ? undefined : Number.parseFloat(raw);
		return sendJson(res, 200, readPace(minExplore));
	}
	if (req.method === "GET" && segments[0] === "evidence") return serveEvidence(runsDir, segments, res);
	if (
		req.method === "POST" &&
		["/api/image-feedback", "/api/decision", "/api/decision/knot", "/api/decision/refute"].includes(url.pathname)
	) {
		try {
			return await handlePost(runsDir, url.pathname, req, res);
		} catch (e) {
			return sendJson(res, 400, { error: (e as Error).message });
		}
	}
	sendJson(res, 404, { error: "not found" });
}

/** Start the server on loopback; port 0 picks a free port (used by tests). */
export async function startUi(runsDir: string, port = 4710, options: UiOptions = {}) {
	const server = createServer((req, res) => void handle(runsDir, req, res, options));
	await new Promise<void>((ok) => server.listen(port, "127.0.0.1", ok));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
	return { url, server };
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Command Center</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#fbfaf7;--panel:#ffffff;--panel2:#f1efe9;--line:#c9c4b8;--fg:#1a1a1a;--dim:#514d45;--ok:#14532d;--bad:#991b1b;--amber:#8a4b00;--knot:#4b5563;--acc:#1d4ed8;--fog:#e7e4dc}
*{box-sizing:border-box}
html,body{height:100%;margin:0;overflow:hidden}
body{background:var(--bg);color:var(--fg);font:13px/1.45 ui-sans-serif,system-ui,sans-serif}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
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
main[data-tab=review]{grid-template-columns:minmax(320px,1.1fr) minmax(360px,1.6fr) 280px}
#runway{display:flex;gap:10px;align-items:center;padding:6px 14px;border-bottom:2px solid var(--ok);background:var(--panel2)}
#runway[hidden]{display:none}
#runway .t{font-weight:700;color:var(--ok)}
#runway .tk{display:flex;gap:6px;align-items:center;font:12px/1.4 ui-monospace,monospace}
#runway .ship{background:var(--ok);border-color:var(--ok);color:#fff}
#mapbox{min-height:0;overflow:auto;padding:10px}
#map{display:block;width:100%;height:auto}
#map text{font:12px ui-sans-serif,system-ui,sans-serif;fill:var(--fg)}
#map .sub{fill:var(--dim);font-size:11px}
#map .node{cursor:pointer}
#map .node.sel .box{stroke:var(--acc);stroke-width:3}
#map .fog-untouched{fill:#fbfaf7;stroke:var(--dim);stroke-dasharray:5 4}
#map .fog-skimmed{fill:var(--fog);stroke:var(--dim)}
#map .fog-deep{fill:#cbd5c0;stroke:var(--fg)}
#map .fog-blocked{fill:url(#hatch);stroke:var(--bad);stroke-dasharray:2 3}
#map .beacon-realization{fill:var(--bad)}
#map .beacon-intention{fill:var(--amber)}
#map .beacon-discipline{fill:#92400e}
#map .beacon-knot{fill:var(--knot)}
#map .beacon-calibration{fill:var(--acc)}
#map .scout{fill:var(--acc)}
@media (prefers-reduced-motion:no-preference){#map .scout{animation:pulse 2.4s ease-in-out infinite}@keyframes pulse{0%,100%{opacity:1}50%{opacity:.35}}}
#front{padding:0 12px}
.headline{border-bottom:1px solid var(--line);padding:10px 0}
.headline h3{font-size:15px;margin:0 0 4px;line-height:1.25}
.headline .frame{text-transform:uppercase;letter-spacing:.5px;font-size:10px;padding:0 6px;border-radius:9px;border:1px solid var(--line);margin-right:6px}
.headline .frame.realization{color:var(--bad);border-color:var(--bad)}
.headline .frame.intention{color:var(--amber);border-color:var(--amber)}
.headline .frame.discipline{color:#92400e;border-color:#92400e}
.headline .frame.testability{color:var(--knot);border-color:var(--knot)}
.headline .ctl{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
#blind{padding:0 12px 12px}
#blind .bs{border-bottom:1px solid var(--line);padding:8px 0}
.pane{min-height:0;overflow:auto;border-right:1px solid var(--line)}
.pane:last-child{border-right:0}
.panehd{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:6px;padding:8px;background:var(--panel);border-bottom:1px solid var(--line)}
.panehd .grow{flex:1}
.badge{border:1px solid var(--line);border-radius:10px;padding:0 6px;font-size:10px;color:var(--dim)}
.badge.ok{color:var(--ok);border-color:var(--ok)}
.badge.bad{color:var(--bad);border-color:var(--bad)}
label{display:block;color:var(--dim);font-size:11px;margin-bottom:3px}
textarea{width:100%;min-height:56px;resize:vertical;background:var(--panel);color:var(--fg);border:1px solid var(--line);border-radius:6px;padding:6px;font:12px/1.4 ui-monospace,monospace}
.row{display:flex;gap:6px}
.row .grow{flex:1}
main[data-tab=vault],main[data-tab=pace]{grid-template-columns:1fr}
#vaulttab,#pacetab{display:none;min-height:0;overflow:hidden;grid-template-rows:auto minmax(0,1fr)}
#vaultbody,#pacebody{min-height:0;overflow:auto;padding:10px 14px}
#storyview{display:none;overflow:auto;padding:10px 12px;min-height:0;border-top:2px solid var(--line)}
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
<header><h1>Notice Board</h1>
<button id="tab-review" class="on">Notice Board</button><button id="tab-vault">HTSM Vault</button><button id="tab-pace">Pace & Wave</button>
<span class="grow"></span><span id="pulse" class="dim"></span><span id="msg"></span></header>
<section id="runway" aria-label="Shipping Runway" hidden></section>
<main id="main" data-tab="review">
<section id="territory" class="pane">
<div class="panehd"><span>Territory Map</span><span class="grow"></span><button id="map-all" class="on">All ground</button><span id="mapcount" class="dim"></span></div>
<div id="mapbox"><svg id="map" role="img" aria-label="Territory map: projects, subsystems, fog of war and live scouts"></svg></div>
</section>
<section id="board" class="pane">
<div class="panehd"><span id="boardhd">Front page</span><span class="grow"></span><span id="boardcount" class="dim"></span></div>
<div id="front"></div>
<div id="storyview"></div>
</section>
<section id="obstacles" class="pane">
<div class="panehd"><span>Testing Obstacles &amp; Blind Spots</span></div>
<div id="blind"></div>
</section>
<section id="vaulttab"><div class="panehd"><span>HTSM Vault</span><span class="grow"></span><span id="vaultcount" class="dim"></span></div><div id="vaultbody"></div></section>
<section id="pacetab"><div class="panehd"><span>Pace & Wave</span><span class="grow"></span><button id="pace-refresh">Refresh</button></div><div id="pacebody"></div></section>
</main></div>
<script>
var state={queue:[],runs:[],decisions:[],trace:{events:[]}};
var territory={projects:[],scouts:[]};
var vault={projects:[],notes:[],coachingCount:0,toolBacklog:[],recentObstacles:[]};
var pace={plan:null,brief:""};
var SFDPOT=["Structure","Function","Data","Interfaces","Platform","Operations","Time"];
var FRAMES=["Realization","Discipline","Intention","Testability"];
var tab="review",focus=null,open=null,knotted={},vaultProj="all",vaultSel=null;
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function msg(t){document.getElementById("msg").textContent=t}
function refresh(){return fetch("/api/state").then(function(r){return r.json()}).then(function(s){state=s;render()}).catch(function(e){msg("offline: "+e.message)})}
function fetchMap(){return fetch("/api/territory-map").then(function(r){return r.json()}).then(function(g){territory=g;renderMap();renderRunway();renderPulse()}).catch(function(e){msg("map offline: "+e.message)})}

function render(){renderTabs();renderBoard();renderBlindSpots();
if(tab==="vault")renderVault();if(tab==="pace")renderPace()}
function setDisp(id,on){var el=document.getElementById(id);if(!el)return;
if(!on){el.style.display="none";return}
el.style.display=(id==="vaulttab"||id==="pacetab")?"grid":""}
function renderTabs(){document.getElementById("main").dataset.tab=tab;
document.getElementById("tab-review").className=tab==="review"?"on":"";
document.getElementById("tab-vault").className=tab==="vault"?"on":"";
document.getElementById("tab-pace").className=tab==="pace"?"on":"";
setDisp("territory",tab==="review");setDisp("board",tab==="review");setDisp("obstacles",tab==="review");
setDisp("vaulttab",tab==="vault");setDisp("pacetab",tab==="pace")}
function onNode(d){focus=focus===d?null:d;renderMap();renderBoard();renderBlindSpots()}
function renderRunway(){
var el=document.getElementById("runway");
var runway=[];
(territory.projects||[]).forEach(function(p){(p.runway||[]).forEach(function(t){runway.push(t)})});
if(!runway.length){el.hidden=true;el.innerHTML="";return}
el.hidden=false;
el.innerHTML='<span class="t">Shipping Runway</span>'+runway.map(function(t){
return '<span class="tk">'+esc(t.branch)+' @ '+esc(t.sha||"?")+' <span class="pill">'+esc(t.state)+'</span>'+
'<button class="ship" data-ship="'+esc(t.id)+'">Ship '+esc(t.branch)+' @ '+esc(t.sha||"?")+' &rarr;</button></span>'}).join("");
queryAll("[data-ship]").forEach(function(b){b.onclick=function(){decide("accepted")}})}
function renderPulse(){var el=document.getElementById("pulse");
var live=(territory.scouts||[]);
el.textContent=live.length?live.length+" scout(s) in the field":""}
function ntick(ms){var m=Math.round(ms/1000);return m<60?m+"s":Math.round(m/60)+"m"}
function renderMap(){
var svg=document.getElementById("map");if(!svg)return;
var projects=territory.projects||[];
var rows=0,parts=[];
projects.forEach(function(p){rows+=Math.max(1,(p.nodes||[]).length)});
var H=Math.max(220,60+rows*92);
svg.setAttribute("viewBox","0 0 360 "+H);
parts.push('<defs><pattern id="hatch" width="8" height="8" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">'+
'<rect width="8" height="8" fill="#fef2f2"/><line x1="0" y1="0" x2="0" y2="8" stroke="#fecaca" stroke-width="2"/></pattern></defs>');
var y=10;
projects.forEach(function(p){
parts.push('<text x="0" y="'+(y+12)+'" font-weight="700">'+esc(p.name)+'</text>');
if(p.kind==="runway")parts.push('<text class="sub" x="80" y="'+(y+12)+'">verified branches on the runway edge</text>');
y+=20;
(p.nodes||[]).forEach(function(n){
var key=p.name+"/"+n.id;
var label=n.title.length>28?n.title.slice(0,27)+"…":n.title;
parts.push('<g class="node'+(focus===key?" sel":"")+'" data-node="'+esc(key)+'" data-project="'+esc(p.name)+'" data-subsystem="'+esc(n.id)+'">'+
'<rect class="box fog-'+esc(n.depth)+'" x="10" y="'+y+'" width="250" height="46" rx="8"></rect>'+
(n.depth==="blocked"?'<rect x="10" y="'+y+'" width="5" height="46" rx="2" fill="#991b1b"></rect>':"")+
'<text x="22" y="'+(y+19)+'">'+esc(label)+'</text>'+
'<text class="sub" x="22" y="'+(y+37)+'">'+esc(n.depth)+(n.scouts.length?" · "+n.scouts.length+" scouting":"")+'</text>');
(n.beacons||[]).forEach(function(b,i){
parts.push('<circle class="beacon-'+esc(b.kind)+'" cx="'+(272+i*16)+'" cy="'+(y+23)+'" r="6"><title>'+esc(b.kind+": "+b.label)+'</title></circle>')});
(n.scouts||[]).forEach(function(s,i){
parts.push('<circle class="scout" cx="'+(286+i*16)+'" cy="'+(y+23)+'" r="4"><title>'+esc(s.worker+" · "+ntick(s.elapsedMs))+'</title></circle>')});
parts.push('</g>');
y+=60});
y+=6});
if(!projects.length)parts.push('<text x="0" y="30" class="sub">No territory mapped yet — run the RST gardener after an explore session.</text>');
svg.innerHTML=parts.join("");
queryAll("[data-node]").forEach(function(g){g.onclick=function(){onNode(g.getAttribute("data-node"))}})}

function srcOf(it,im){var x=it.images[im];return x?"/evidence/"+encodeURIComponent(it.runId)+"/"+encodeURIComponent(x.agent)+"/"+encodeURIComponent(x.file):""}
function queryAll(sel){var out=[];document.querySelectorAll(sel).forEach(function(el){out.push(el)});return out}
function slug(text){return String(text||"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,48)||"general"}
/** Which project/subsystem a run belongs to, folded the way the map folds it. */
/** A headline lands on the node a reader would click: the server owns the folding rules. */
function areaOf(it){var a=it.area||{project:"general",id:"general",title:"General"};
return {project:a.project,subsystem:a.id,key:a.project+"/"+a.id,title:a.title}}
/** The frame tag a finding carries, from its oracle or the story's dark lenses. */
function frameOf(f){for(var i=0;i<FRAMES.length;i++){
if(String(f.oracle||"").toLowerCase().indexOf(FRAMES[i].toLowerCase())>=0)return FRAMES[i]}
return "Realization"}
/** Bad news first: open risks, then findings, then the shipped ground. */
function headlines(){
var out=[];
state.queue.forEach(function(it){
var area=areaOf(it);
if(it.state==="pending")(it.findings||[]).forEach(function(f){out.push({it:it,area:area,frame:frameOf(f),title:f.problem,
problem:f.problem,example:f.example,oracle:f.oracle,weight:1})});
((it.story&&it.story.story&&it.story.story.howIsTheProduct&&it.story.story.howIsTheProduct.openRisks)||[]).forEach(function(r){
out.push({it:it,area:area,frame:"Realization",title:r,problem:r,example:"",oracle:"",weight:2})})});
out=out.filter(function(h){return !knotted[h.it.id+"|"+h.title]});
out.sort(function(a,b){return a.weight-b.weight||Date.parse(b.it.createdAt)-Date.parse(a.it.createdAt)});
return out.slice(0,5)}
function boardHead(h){
return '<div class="headline"><h3><span class="frame '+h.frame.toLowerCase()+'">'+esc(h.frame)+'</span>'+esc(h.title)+'</h3>'+
'<div class="muted">'+esc(h.area.project+" · "+h.area.title+" · "+h.it.runId.slice(0,19))+'</div>'+
(h.problem&&h.problem!==h.title?'<div><b>Problem:</b> '+esc(h.problem)+'</div>':"")+
(h.example?'<div><b>Example:</b> '+esc(h.example)+'</div>':"")+
(h.oracle?'<div><b>Oracle:</b> '+esc(h.oracle)+'</div>':"")+
thumbsHtml(h.it)+
'<div class="ctl">'+
'<button data-act="fix" data-run="'+esc(h.it.id)+'">Fix before ship</button>'+
'<button data-act="spec" data-run="'+esc(h.it.id)+'">Spec conference</button>'+
'<button data-act="probe" data-run="'+esc(h.it.id)+'">Probe deeper</button>'+
'<button data-act="knot" data-run="'+esc(h.it.id)+'" data-claim="'+esc(h.title)+'">Knot / Defer&hellip;</button>'+
'<button data-act="refute" data-run="'+esc(h.it.id)+'" data-claim="'+esc(h.title)+'">Refute oracle&hellip;</button>'+
'<button data-act="depth" data-run="'+esc(h.it.id)+'">Depth on demand</button>'+
'</div></div>'}
function renderBoard(){
var hs=headlines().filter(function(h){return !focus||h.area.key===focus});
var head=document.getElementById("boardhd");
var host=document.getElementById("front"),sv=document.getElementById("storyview");
head.textContent=focus?"Notice Board · "+focus.split("/")[1]:"Front page";
document.getElementById("boardcount").textContent=hs.length?"":"no headline";
host.innerHTML=hs.length?hs.map(boardHead).join(""):'<div class="muted" style="padding:10px">No headline here. Quiet ground is not safe ground — check the fog on the map.</div>';
if(open){sv.style.display="block";sv.innerHTML=storyHtml(open)+'<div class="ctl"><button data-act="close">Close depth</button></div>'}
else{sv.style.display="none";sv.innerHTML=""}
queryAll("[data-act]").forEach(function(b){b.onclick=function(){act(b)}});
wireThumbs()}
function renderBlindSpots(){
var host=document.getElementById("blind");
var byArea={};
(territory.projects||[]).forEach(function(p){(p.nodes||[]).forEach(function(n){
if(n.depth!=="blocked")return;
var key=p.name+"/"+n.id;if(focus&&focus!==key)return;
byArea[key]=byArea[key]||{key:key,title:n.title,items:[]};
(n.beacons||[]).forEach(function(b){if(b.kind==="discipline"||b.kind==="knot")byArea[key].items.push(b.label)})})});
(vault.recentObstacles||[]).forEach(function(o){
if(!focus)return;byArea[focus]=byArea[focus]||{key:focus,title:focus.split("/")[1],items:[]};
if(byArea[focus])byArea[focus].items.push("["+o.kind+"] "+o.obstacle)});
var rows=Object.keys(byArea).map(function(k){return byArea[k]});
host.innerHTML=rows.length?rows.map(function(r){
return '<div class="bs"><b>'+esc(r.title)+'</b><div class="muted">'+esc(r.items.join(" · ")||"cannot observe this ground yet")+'</div>'+
'<div class="ctl"><button data-seam="'+esc(r.key)+'">Build seam &rarr;</button></div></div>'}).join(""):
'<div class="muted" style="padding:10px">No testability wall recorded here.</div>';
queryAll("[data-seam]").forEach(function(b){b.onclick=function(){msg("seam queued for "+b.getAttribute("data-seam"))}})}
/** One note, one act. Every write is append-only; nothing needs a multi-field form. */
function act(b){
var kind=b.getAttribute("data-act");
if(kind==="depth"){open=state.queue.filter(function(it){return it.id===b.getAttribute("data-run")})[0]||null;renderBoard();return}
if(kind==="close"){open=null;renderBoard();return}
if(kind==="knot"){var runId=b.getAttribute("data-run"),claim=b.getAttribute("data-claim");
var h=headlines().filter(function(x){return x.it.id===runId})[0];
var rationale=prompt("Why defer this?","not the top blocker");if(rationale===null)return;
var wake=prompt("Wake on which paths or milestone?","src/","");
if(wake===null)return;
post("/api/decision/knot",{project:(h&&h.area.project)||"harness",subsystem:(h&&h.area.subsystem)||"general",
findingTitle:claim,rationale:rationale,wakeTrigger:wake})
.then(function(j){knotted[runId+"|"+claim]=true;msg("knotted "+j.note.id);renderBoard()}).catch(function(e){msg("error: "+e.message)});return}
if(kind==="refute"){var rid=b.getAttribute("data-run"),rclaim=b.getAttribute("data-claim");
var rh=headlines().filter(function(x){return x.it.id===rid})[0];
var correction=prompt("One-line correction to the oracle","ADR 00xx allows this");if(correction===null)return;
post("/api/decision/refute",{project:(rh&&rh.area.project)||"harness",subsystem:(rh&&rh.area.subsystem)||"general",
refutedClaim:rclaim,correction:correction})
.then(function(j){msg("calibrated "+j.note.id);knotted[rid+"|"+rclaim]=true;renderBoard();fetchMap()}).catch(function(e){msg("error: "+e.message)});return}
msg(kind+" queued");fetchMap()}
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
function decide(verdict){var it=state.queue.filter(function(x){return x.state==="pending"&&x.sha})[0];if(!it)return;
post("/api/decision",{runId:it.runId,spec:it.spec,sha:it.sha,worktree:it.worktree,title:it.title,verdict:verdict,note:""})
.then(function(){msg("shipped "+it.spec);return refresh()}).catch(function(e){msg("error: "+e.message)})}
document.getElementById("tab-review").onclick=function(){tab="review";render()};
document.getElementById("tab-vault").onclick=function(){tab="vault";render();fetchVault()};
document.getElementById("tab-pace").onclick=function(){tab="pace";render();fetchPace()};
document.getElementById("map-all").onclick=function(){focus=null;open=null;renderMap();renderBoard();renderBlindSpots()};
document.getElementById("pace-refresh").onclick=function(){fetchPace()};
refresh();
fetchMap();
fetchVault();
fetchPace();
setInterval(function(){var a=document.activeElement;
if(a&&/input|textarea/i.test(a.tagName))return;refresh();fetchMap()},4000);
</script></body></html>`;

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	const port = Number(process.argv[2] ?? 4710) || 4710;
	const runsDir = resolve(process.env.RUNS_DIR ?? "runs");
	if (!existsSync(runsDir))
		console.log(`(no runs at ${runsDir}; set RUNS_DIR to point at an existing runs/ directory)`);
	startUi(runsDir, port).then(({ url }) => console.log(`Command Center on ${url} (runs: ${runsDir})`));
}

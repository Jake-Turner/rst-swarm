/**
 * The Notice Board & Live Territory Map (docs/decision-loop.md §4–§5): news is read, not cleared.
 * Zero-dependency Node server: `node src/swarms/ui.ts [port]` (default 4710).
 *
 *  GET  /                          single screen: Shipping Runway, SVG Territory Map, Front-Page Notice Board, Vault, Pace
 *  GET  /api/state                 runs, the review queue (core/review-queue.ts) + story/debrief/findings/evidenceMeta, decisions, trace tail
 *  GET  /api/vault                 living HTSM Vault notes (vault/<project>/product-elements/*.json) + coaching backlog
 *  GET  /api/territory-map         deterministic TerritoryGraph (core/territory-map.ts) from vault/ + queue-state.json + the runway
 *  GET  /api/cockpit               presentation model (core/cockpit-viewmodel.ts): Round Earth nodes, vault memory, pace donut + wave cards
 *  GET  /api/pace                  today's pace plan + brief (core/budget-pace.ts over the billing config)
 *  GET  /evidence/<runId>/<agent>/<file>   safe static serving from runs/<runId>/evidence/<agent>/<file>
 *  GET  /api/health                P13 process health (core/process-health.ts): ship rejections, lab preflights, worktree risk; informational
 *  POST /api/health/ack            append {id, by, ts} to runs/health-acks.jsonl (P8: the founder acknowledges a rejected ship ticket)
 *  POST /api/image-feedback        append {ts, runId, spec, agent, file, note} to runs/image-feedback.jsonl
 *  POST /api/decision              append {ts, runId, spec, sha, worktree, title, verdict, note, imageNotes}
 *  POST /api/finding/retract       append a finding_retracted event to runs/<runId>/trace.jsonl (core/findings.ts)
 *  POST /api/decision/knot         append a knotted deferral to vault/<project>/decisions.jsonl
 *  POST /api/decision/refute       append an oracle calibration to vault/<project>/calibrations.jsonl
 *  GET  /api/next-moves            the ranked, explained moves (core/next-moves.ts) over the ledger and coverage
 *  GET  /api/testing-story         the Testing Story panel (core/testing-story-panel.ts) over the same core report as testing_story
 *  POST /api/next-moves/veto       append {ts, id, by, reason} to runs/next-moves-vetoes.jsonl (P8: the founder says no)
 *  POST /api/next-moves/approve    queue {id, by} into the engine inbox through core/queue-work.ts, within the caps
 *  POST /api/queue/hold            hold {project, kind?, by, why} through core/queue-hold.ts, so the engine runs none of them
 *  POST /api/queue/release         release {project, kind?, by} through core/queue-hold.ts: open rows the engine may run
 *  GET  /api/review                pending reviews as lanes (core/review-lanes.ts), for the Review tab
 *  POST /api/review/decide         accept/reject item ids, through core/review-decisions.ts; `by` required
 *  POST /api/review/integrate      land the accepted, unlanded builds through the integration port; `by` required
 *
 * The map and queue logic are pure core; this file only reads runs/, vault/, queue-state.json and appends rows.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBillingConfig, loadPortfolio } from "../adapters/fs/billing-config.ts";
import {
	bedrockLabel,
	buildRoundEarthModel,
	computeDisciplineMixDonut,
	deduplicateCards,
	factorFromName,
	foldToCanonicalArea,
	inferFactor,
	KNOWN_PROJECTS,
	type PetalSignal,
	type RoundEarthNode,
	type ScoutSignal,
	stripBackticks,
	summarizeHeadline,
	translatePaceValue,
} from "../core/cockpit-viewmodel.ts";
import { formatPaceBrief, type PacePlan, planPace, selectActiveBucket } from "../core/budget-pace.ts";
import { areaCoverage } from "../core/coverage.ts";
import { type NextMove, rankNextMoves } from "../core/next-moves.ts";
import { type TestingStoryPanel, testingStoryPanel } from "../core/testing-story-panel.ts";
import { renderTestingStory, testingStory } from "../core/testing-story.ts";
import { planQueueWork, queueWorkLine, refusalLine } from "../core/queue-work.ts";
import { heldSummary, type HoldableRow } from "../core/queue-hold.ts";
import { spendHeadroomEur, spendTodayByShareKey, utcDayStart } from "../core/portfolio.ts";
import { riskFreshness } from "../core/htsm-vault.ts";
import { defaultEngineInbox } from "../adapters/engine/fs-engine-inbox.ts";
import { liveQueueHold, liveQueueRelease } from "../adapters/mcp/server.ts";
import type { Portfolio } from "../core/portfolio.ts";
import { readWorkLedger, readEngineTodaySpendUsd } from "../adapters/engine/read-work-ledger.ts";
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
import { configuredEngineDecisionsFile, fsDecisionLedger } from "../adapters/engine/fs-decision-ledger.ts";
import { FsFindingStore } from "../adapters/fs/finding-store.ts";
import { readToolsmithCards } from "../adapters/fs/read-toolsmith-runs.ts";
import { collectProcessHealthOffThread } from "../adapters/health/health-worker.ts";
import { appendHealthAck } from "../adapters/health/process-health.ts";
import { defaultEngineStateFile, readLiveWork } from "../adapters/live-work/read-live-work.ts";
import type { LiveWork } from "../core/live-work.ts";
import { appendDecisionUndo, readDecisionHistory } from "../adapters/vault/decisions.ts";
import { retractFinding, visibleFindings } from "../core/findings.ts";
import type { ProcessHealthReport } from "../core/process-health.ts";
import { type CachedReader, staleWhileRevalidate } from "../core/stale-while-revalidate.ts";
import type { ReviewPanel } from "../core/review-panel.ts";
import {
	decideRoute,
	integrateRoute,
	REVIEW_TAB_CSS,
	REVIEW_TAB_HTML,
	REVIEW_TAB_JS,
	reviewPayload,
} from "./ui-review.ts";
import type { AcceptedIntegrationPort } from "../core/integration-port.ts";
import {
	buildTerritoryGraph,
	canonicalSubsystemId,
	canonicalSubsystemTitle,
	isOnRunway,
	type NodeInput,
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

/** One recorded, unretracted finding (core/findings.ts), each field capped at FINDING_LIMIT. */
export interface Finding {
	/** core findingId: what a retraction names. */
	id: string;
	agent: string;
	/** One-line card headline (<= 90 chars) shaped by core/cockpit-viewmodel.ts. */
	headline: string;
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
	/** Canonical Round Earth area title (core/cockpit-viewmodel.ts); absent when the item leaks from another project. */
	cockpitArea?: string;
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

/**
 * The run's findings as the FindingStore recorded them, minus retractions. Never the raw rst_finding
 * calls in the trace: a refused call, or a check_only one, is an attempt, not a finding.
 */
function findingsOf(runsDir: string, runId: string): Finding[] {
	const store = new FsFindingStore(runsDir);
	return visibleFindings(store.recorded(runId), store.retractions(runId)).map((f) => ({
		id: f.id,
		agent: f.agent,
		headline: summarizeHeadline(f.problem),
		problem: f.problem.slice(0, FINDING_LIMIT),
		example: f.example.slice(0, FINDING_LIMIT),
		oracle: f.oracle.slice(0, FINDING_LIMIT),
	}));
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
	enriched.cockpitArea = foldToCanonicalArea(project, name) ?? undefined;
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

/** The decision ledgers at their files: the project's engine file when configured, plus runs/decisions.jsonl. */
function decisionLedger(runsDir: string) {
	return fsDecisionLedger(join(runsDir, "decisions.jsonl"), configuredEngineDecisionsFile(process.env));
}

/**
 * The review queue on its own, as the MCP server hands it to review_queue and review_decide: the
 * same runs, the same two ledgers and the same decision matching readState uses, so a verdict made
 * from either surface decides the item on both.
 */
export function readReviewQueue(runsDir: string): ReviewItem[] {
	return buildReviewQueue(listRuns(runsDir), decisionLedger(runsDir).read());
}

/** `GET /api/review`: one project's pending lanes from core/review-lanes.ts. No project, no lanes. */
export function readReview(runsDir: string, url: URL): ReviewPanel | { error: string } {
	const project = (url.searchParams.get("project") ?? "").trim().toLowerCase();
	if (project === "") return { error: "project required" };
	return reviewPayload(readReviewQueue(runsDir), project, new Date());
}

export function readState(runsDir: string): State {
	const runs = listRuns(runsDir);
	// Both ledgers: a verdict written to the project's engine file makes its item decided here too.
	const decisions = decisionLedger(runsDir).read();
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
	riskStaleSessions?: number,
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
				if (isOnRunway(ticket.state)) runway.push({ ...ticket, id: ticket.id || `${project}-${ticket.branch}` });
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
		...(riskStaleSessions === undefined ? {} : { riskStaleSessions }),
	});
}

export interface CockpitState {
	projects: string[];
	/** Round Earth nodes per project, every canonical area present. */
	roundEarth: Record<string, { bedrock: string; nodes: RoundEarthNode[] }>;
	memory: {
		activity: {
			id: string;
			project: string;
			area: string;
			act: string;
			by: string;
			title: string;
			rationale: string;
			ts: string;
			undone?: { by: string; reason?: string; ts: string };
		}[];
		deferrals: {
			id?: string;
			project: string;
			area: string;
			headline: string;
			rationale: string;
			wakeTrigger: string;
		}[];
		calibrations: { project: string; area: string; claim: string; correction: string }[];
		seams: { tool: string; why: string; payoff?: string; tester: string }[];
	};
	pace: ReturnType<typeof readPaceView>;
}

/** The wave and donut as the Pace tab shows them: plain-English value first, paths folded into details. */
function readPaceView(minExplore?: number) {
	const { plan, brief } = readPace(minExplore);
	const ringOf = (sphere?: string) =>
		sphere === "subterranean" ? "Subterranean" : sphere === "platform" ? "Bedrock" : "Surface";
	return {
		brief,
		bucket: plan.activeBucket
			? {
					label: plan.activeBucket.bucket.label,
					allowanceEur: plan.activeBucket.bucket.allowanceEur,
					spentEur: plan.activeBucket.bucket.spentEur,
					remainingEur: plan.activeBucket.remainingEur,
					daysLeft: plan.activeBucket.daysLeft,
					targetDailyEur: plan.activeBucket.targetDailyEur,
				}
			: null,
		dailyBudgetEur: plan.dailyBudgetEur,
		plannedEur: plan.plannedEur,
		donut: computeDisciplineMixDonut(plan),
		wave: plan.picked.map((item) => ({
			id: `${item.goalId}/${item.activity.id}`,
			project: item.project,
			kind: item.activity.kind,
			ring: ringOf(item.activity.sphere),
			count: item.count,
			eur: item.totalEur,
			...translatePaceValue(item),
		})),
	};
}

/** Findings and vault facts, shaped for the Round Earth map, Vault Memory and Pace tabs. */
export async function readCockpit(
	runsDir: string,
	readRunway: RunwayReader = async () => [],
	vaultDir = resolveVaultDir(runsDir),
	nowMs = Date.now(),
): Promise<CockpitState> {
	const vault = readVault(runsDir, vaultDir);
	const staleAfter = loadPortfolio().riskStaleSessions;
	const graph = await readTerritoryMap(runsDir, readRunway, vaultDir, nowMs, staleAfter);
	const queue = readState(runsDir).queue;
	const signals = new Map<string, PetalSignal[]>();
	const push = (project: string, signal: PetalSignal) => {
		const list = signals.get(project) ?? [];
		list.push(signal);
		signals.set(project, list);
	};
	for (const note of vault.notes) {
		const project = note.project.toLowerCase();
		const area = note.title || note.id;
		const testing = note.story?.howIsTheTesting;
		for (const name of testing?.sfdpotCovered ?? []) {
			const factor = factorFromName(name);
			if (factor) push(project, { area, factor, state: "clear" });
		}
		for (const risk of note.openRisks ?? []) {
			// The grade rides along, and a risk no session re-checked reads stale even while it stays open.
			if (risk.status !== "resolved")
				push(project, {
					area,
					factor: inferFactor(risk.risk),
					state: "risk",
					label: `${risk.evidence ?? "unknown"}${riskFreshness(risk, note, staleAfter) === "stale" ? " · stale" : ""}`,
					stale: riskFreshness(risk, note, staleAfter) === "stale",
				});
		}
		for (const obstacle of testing?.obstacles ?? [])
			push(project, {
				area,
				factor: inferFactor(obstacle, "Ope"),
				state: "wall",
				label: summarizeHeadline(obstacle, 90),
			});
	}
	for (const item of queue) {
		if (item.state !== "pending" || !item.area) continue;
		for (const finding of item.findings ?? [])
			push(item.area.project, {
				area: item.cockpitArea ?? item.spec,
				factor: inferFactor(finding.problem),
				state: "risk",
				label: finding.problem,
			});
	}
	const roundEarth: CockpitState["roundEarth"] = {};
	for (const project of KNOWN_PROJECTS) {
		const scouts: ScoutSignal[] = [];
		for (const node of graph.projects.find((p) => p.name === project)?.nodes ?? [])
			for (const scout of node.scouts) scouts.push({ area: node.id, scout });
		roundEarth[project] = {
			bedrock: bedrockLabel(project),
			nodes: buildRoundEarthModel({ project, signals: signals.get(project) ?? [], scouts }),
		};
	}
	const activity: CockpitState["memory"]["activity"] = [];
	const deferrals: CockpitState["memory"]["deferrals"] = [];
	const calibrations: CockpitState["memory"]["calibrations"] = [];
	for (const project of KNOWN_PROJECTS) {
		const history = readDecisionHistory(vaultDir, project);
		const undoneIds = new Set(history.filter((d) => d.undone).map((d) => d.id));
		for (const d of history) {
			const area = foldToCanonicalArea(project, d.subsystem || d.title) ?? d.subsystem;
			activity.push({
				id: d.id,
				project,
				area,
				act: d.act,
				by: d.by ?? "pm",
				title: summarizeHeadline(d.title),
				rationale: summarizeHeadline(d.rationale ?? "", 140),
				ts: d.ts,
				...(d.undone ? { undone: d.undone } : {}),
			});
		}
		for (const row of readJsonl<Record<string, unknown>>(join(vaultDir, project, "decisions.jsonl"))) {
			if (row.kind === "undo") continue;
			const id = str(row.id);
			if (id && undoneIds.has(id)) continue;
			const area = foldToCanonicalArea(project, str(row.subsystem) || str(row.findingTitle) || str(row.title));
			if (area)
				deferrals.push({
					...(id ? { id } : {}),
					project,
					area,
					headline: summarizeHeadline(str(row.findingTitle) || str(row.title)),
					rationale: summarizeHeadline(str(row.rationale), 140),
					wakeTrigger:
						typeof row.wakeTrigger === "string"
							? row.wakeTrigger
							: str((row.wakeTrigger as Record<string, unknown> | undefined)?.milestone),
				});
		}
		for (const row of readJsonl<Record<string, unknown>>(join(vaultDir, project, "calibrations.jsonl"))) {
			const area = foldToCanonicalArea(project, str(row.subsystem) || str(row.refutedClaim));
			if (area)
				calibrations.push({
					project,
					area,
					claim: summarizeHeadline(str(row.refutedClaim)),
					correction: summarizeHeadline(str(row.correction), 140),
				});
		}
	}
	activity.sort((a, b) => b.ts.localeCompare(a.ts));
	const seams = vault.toolBacklog.map((t) => ({
		tool: summarizeHeadline(t.tool, 70),
		why: summarizeHeadline(t.why, 140),
		...(t.payoff ? { payoff: summarizeHeadline(t.payoff, 100) } : {}),
		tester: t.tester,
	}));
	return {
		projects: [...KNOWN_PROJECTS],
		roundEarth,
		memory: { activity, deferrals, calibrations, seams },
		pace: readPaceView(),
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

async function handlePost(
	runsDir: string,
	pathname: string,
	req: IncomingMessage,
	res: ServerResponse,
	options: UiOptions = {},
) {
	const row = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
	if (pathname === "/api/review/decide" || pathname === "/api/review/integrate") {
		const items = readReviewQueue(runsDir);
		const answer =
			pathname === "/api/review/decide"
				? decideRoute(runsDir, items, row, new Date().toISOString())
				: integrateRoute(runsDir, items, row, options);
		return sendJson(res, answer.status, answer.body);
	}
	if (pathname === "/api/decision/knot" || pathname === "/api/decision/refute")
		return handleDecisionNote(resolveVaultDir(runsDir), pathname, row, res);
	if (pathname === "/api/decision/undo") {
		const project = str(row.project).trim();
		const id = str(row.id).trim();
		if (!safeSegment(project) || !id) return sendJson(res, 400, { error: "project and id required" });
		appendDecisionUndo(resolveVaultDir(runsDir), {
			project,
			targetId: id,
			by: str(row.by).trim() || "pm",
			reason: str(row.reason).trim().slice(0, NOTE_LIMIT),
			ts: new Date().toISOString(),
		});
		return sendJson(res, 200, { ok: true, id });
	}
	if (pathname === "/api/next-moves/veto") {
		const id = str(row.id).trim();
		if (!id) return sendJson(res, 400, { error: "id required" });
		const veto = {
			ts: new Date().toISOString(),
			id,
			by: str(row.by).trim() || "cockpit reviewer",
			reason: str(row.reason).trim().slice(0, NOTE_LIMIT),
		};
		appendRow(join(runsDir, "next-moves-vetoes.jsonl"), veto);
		return sendJson(res, 200, { ok: true, veto });
	}
	if (pathname === "/api/next-moves/approve") {
		const id = str(row.id).trim();
		if (!id) return sendJson(res, 400, { error: "id required" });
		const answer = await queueWork(runsDir, id, str(row.by).trim() || "cockpit reviewer");
		// A refusal is an answer, not a fault: the panel shows the line and the ranking stays as it was.
		return sendJson(res, 200, { ok: answer.startsWith("queued"), answer });
	}
	if (pathname === "/api/queue/hold" || pathname === "/api/queue/release") {
		const project = str(row.project).trim().toLowerCase();
		if (!project) return sendJson(res, 400, { error: "project required" });
		const by = str(row.by).trim() || "cockpit reviewer";
		const kind = str(row.kind).trim();
		const filter = { project, ...(kind ? { kind } : {}) };
		// The hold's reason is the founder's words, so the panel asks for one; a release needs no reason.
		const why = str(row.why).trim();
		const answer =
			pathname === "/api/queue/hold" ? liveQueueHold({ ...filter, by, why }) : liveQueueRelease({ ...filter, by });
		return sendJson(res, 200, {
			ok: !answer.startsWith("refused:"),
			answer,
			held: heldSummary(defaultEngineInbox().read() as HoldableRow[]),
		});
	}
	if (pathname === "/api/health/ack") {
		const id = str(row.id);
		if (!id) return sendJson(res, 400, { error: "id required" });
		appendHealthAck(runsDir, id, str(row.by) || "founder");
		healthReader(runsDir).invalidate();
		return sendJson(res, 200, { ok: true });
	}
	const runId = str(row.runId);
	if (!runId || !safeSegment(runId)) return sendJson(res, 400, { error: "runId required" });
	if (pathname === "/api/finding/retract") {
		const done = retractFinding(new FsFindingStore(runsDir), runId, {
			findingId: str(row.findingId),
			reason: str(row.reason).slice(0, NOTE_LIMIT),
			by: str(row.by),
		});
		return done.ok ? sendJson(res, 200, { ok: true }) : sendJson(res, 400, { error: done.error });
	}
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
	decisionLedger(runsDir).append(decision);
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

const HEALTH_CACHE_TTL_MS = 60_000;
const healthReaders = new Map<string, CachedReader<ProcessHealthReport>>();

/** One stale-while-revalidate health reader per runs dir: a warm caller never waits for the worktree scan. */
function healthReader(runsDir: string): CachedReader<ProcessHealthReport> {
	let reader = healthReaders.get(runsDir);
	if (!reader) {
		reader = staleWhileRevalidate(() => collectProcessHealthOffThread({ runsDir }), HEALTH_CACHE_TTL_MS, Date.now);
		healthReaders.set(runsDir, reader);
	}
	return reader;
}

function cachedProcessHealth(runsDir: string, forceRefresh = false): Promise<ProcessHealthReport> {
	return healthReader(runsDir).get({ force: forceRefresh });
}

/** The ranked moves plus what they were ranked against, so the panel can show the cap. */
export interface NextMovesState {
	moves: NextMove[];
	spentTodayByKey: Record<string, number>;
	dailyCapEur: number;
}

/** The vetoes the Cockpit recorded: one JSONL row per vetoed move. */
export function readNextMoveVetoes(runsDir: string): Set<string> {
	return new Set(readJsonl<{ id?: string }>(join(runsDir, "next-moves-vetoes.jsonl")).map((row) => row.id ?? ""));
}

/**
 * next_moves for the Cockpit: the ledger, the coverage view and the founder's portfolio, ranked
 * against today's cap. Read-only, and it starts from no spend per share key because the engine does
 * not report spend that way yet; the vetoes on disk are honoured. `limit` is the ranking's own cut:
 * absent, it is the shortlist's default, and a dispatcher passes the number of open items so it
 * ranks every one of them.
 */
export async function readNextMoves(
	runsDir: string,
	readRunway?: RunwayReader,
	nowMs = Date.now(),
	limit?: number,
): Promise<NextMovesState> {
	const vaultDir = resolveVaultDir(runsDir);
	const ledger = readWorkLedger({ runsDir });
	const graph = await readTerritoryMap(runsDir, readRunway, vaultDir, nowMs);
	const coverage = areaCoverage({
		graph,
		notes: readVault(runsDir, vaultDir).notes as unknown as NodeInput[],
		ledger,
	});
	const portfolio: Portfolio = loadPortfolio();
	const dailyCapEur = selectActiveBucket(loadBillingConfig().buckets, nowMs)?.bucket.dailyCapEur ?? 0;
	const spentTodayByKey = spendTodayByShareKey(portfolio, ledger, utcDayStart(nowMs), readEngineTodaySpendUsd());
	return {
		moves: rankNextMoves({
			ledger,
			coverage,
			portfolio,
			spentTodayByKey,
			dailyCapEur,
			vetoed: readNextMoveVetoes(runsDir),
			// The explores are run against the TTech repo, so their obstacles are TTech tool requests.
			toolsmith: readToolsmithCards(runsDir, "ttech"),
			...(limit === undefined ? {} : { limit }),
		}),
		spentTodayByKey,
		dailyCapEur,
	};
}

/**
 * The Testing Story panel for one project: the same core call testing_story makes (core/testing-story.ts
 * over the Vault's notes, the area coverage and the ranked moves), projected into rows by
 * core/testing-story-panel.ts. One model, two renderings, so the panel and the MCP tool cannot
 * disagree. Read-only; a project with no Vault note has no story, and the panel says so.
 */
export async function readTestingStory(
	runsDir: string,
	project: string,
	readRunway?: RunwayReader,
	nowMs = Date.now(),
	area?: string,
): Promise<{ panel?: TestingStoryPanel; line: string }> {
	const wanted = project.trim().toLowerCase();
	const vaultDir = resolveVaultDir(runsDir);
	const notes = readVault(runsDir, vaultDir).notes.filter((note) => note.project.toLowerCase() === wanted);
	if (notes.length === 0) return { line: "no testing story: the Vault has no note for " + wanted };
	const graph = await readTerritoryMap(runsDir, readRunway, vaultDir, nowMs);
	const ledger = readWorkLedger({ runsDir });
	const coverage = areaCoverage({ graph, notes: notes as unknown as NodeInput[], ledger });
	const moves = await readNextMoves(runsDir, readRunway, nowMs);
	const report = testingStory({
		notes,
		coverage,
		moves: moves.moves,
		project: wanted,
		...(area === undefined || area.trim() === "" ? {} : { area }),
	});
	const text = renderTestingStory(report, area);
	return { panel: testingStoryPanel(report, text), line: text.split("\n")[0] ?? "" };
}

/**
 * The Approve button's one write: queue the move into the engine's inbox within the caps, through the
 * same core path the MCP tool takes. Read-only when the caps refuse it.
 */
export async function queueWork(runsDir: string, id: string, approvedBy: string): Promise<string> {
	const view = await readNextMoves(runsDir);
	const move = view.moves.find((candidate) => candidate.id === id);
	if (!move) return refusalLine("unknown-move");
	const ledger = readWorkLedger({ runsDir });
	const portfolio = loadPortfolio();
	const result = planQueueWork({
		move,
		approvedBy,
		ledger,
		spend: { portfolio, spentTodayByKey: view.spentTodayByKey, dailyCapEur: view.dailyCapEur },
		nowIso: new Date().toISOString(),
	});
	if (!result.ok) return refusalLine(result.reason);
	defaultEngineInbox().append(result.row);
	return queueWorkLine(
		result.row,
		spendHeadroomEur(portfolio, result.row.project ?? move.project, view.spentTodayByKey, view.dailyCapEur),
	);
}

export interface UiOptions {
	/** Injected ShipPort reader; defaults to none, so the stock UI shows a runway only for local tickets. */
	readRunway?: RunwayReader;
	/** Injected process-health reader; defaults to collectProcessHealth over the runs dir. */
	readHealth?: () => Promise<ProcessHealthReport>;
	/** Injected live-work reader; defaults to the engine's queue state plus runs/ traces. */
	readLive?: () => LiveWork;
	/** The port the Review tab's integrate button drives; absent, it refuses and lands nothing. */
	integration?: AcceptedIntegrationPort;
	/** The checkout a project's commits land in; absent or empty, integrate refuses. */
	projectRepo?: (project: string) => string | undefined;
}

/** The page HTML with the core helpers' source pasted in after its opening script tag, so the browser runs the real dedupe. */
function renderPage(): string {
	let source = "";
	for (const fn of PAGE_HELPERS) source += fn.toString() + "\n";
	const tags = PAGE.split("<script>");
	const at = tags[0]!.length + "<script>\n".length;
	return `${PAGE.slice(0, at)}${source}${PAGE.slice(at)}`;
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
		return void res.end(renderPage());
	}
	if (req.method === "GET" && url.pathname === "/api/state") return sendJson(res, 200, readState(runsDir));
	if (req.method === "GET" && url.pathname === "/api/vault") return sendJson(res, 200, readVault(runsDir));
	if (req.method === "GET" && url.pathname === "/api/territory-map")
		return sendJson(res, 200, await readTerritoryMap(runsDir, options.readRunway));
	if (req.method === "GET" && url.pathname === "/api/cockpit")
		return sendJson(res, 200, await readCockpit(runsDir, options.readRunway));
	if (req.method === "GET" && url.pathname === "/api/pace") {
		const raw = url.searchParams.get("minExplore");
		const minExplore = raw === null ? undefined : Number.parseFloat(raw);
		return sendJson(res, 200, readPace(minExplore));
	}
	if (req.method === "GET" && url.pathname === "/api/health") {
		const force = url.searchParams.get("refresh") === "1";
		const report = options.readHealth ? await options.readHealth() : await cachedProcessHealth(runsDir, force);
		return sendJson(res, 200, report);
	}
	if (req.method === "GET" && url.pathname === "/api/next-moves") {
		// The holds the queue carries, so the panel says how many and why before a hold is asked for.
		const held = heldSummary(defaultEngineInbox().read() as HoldableRow[]);
		return sendJson(res, 200, { ...(await readNextMoves(runsDir, options.readRunway)), held });
	}
	if (req.method === "GET" && url.pathname === "/api/testing-story") {
		const project = url.searchParams.get("project") ?? "";
		const area = url.searchParams.get("area") ?? undefined;
		if (project.trim() === "") return sendJson(res, 400, { error: "project is required" });
		return sendJson(res, 200, await readTestingStory(runsDir, project, options.readRunway, Date.now(), area));
	}
	if (req.method === "GET" && url.pathname === "/api/review") return sendJson(res, 200, readReview(runsDir, url));
	if (req.method === "GET" && url.pathname === "/api/live") {
		const live = options.readLive
			? options.readLive()
			: readLiveWork({ runsDir, engineStateFile: defaultEngineStateFile() });
		return sendJson(res, 200, live);
	}
	if (req.method === "GET" && segments[0] === "evidence") return serveEvidence(runsDir, segments, res);
	if (
		req.method === "POST" &&
		[
			"/api/image-feedback",
			"/api/decision",
			"/api/decision/knot",
			"/api/decision/refute",
			"/api/decision/undo",
			"/api/finding/retract",
			"/api/health/ack",
			"/api/next-moves/veto",
			"/api/next-moves/approve",
			"/api/queue/hold",
			"/api/queue/release",
			"/api/review/decide",
			"/api/review/integrate",
		].includes(url.pathname)
	) {
		try {
			return await handlePost(runsDir, url.pathname, req, res, options);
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
	if (port !== 0 && !options.readHealth) void cachedProcessHealth(runsDir);
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
	return { url, server };
}

/** The pure core helpers the inline script inlines by name (it can't import); keep this list in sync. */
const PAGE_HELPERS = [deduplicateCards, stripBackticks];

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>rst-swarm cockpit</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--bg:#f4f6f9;--card:#ffffff;--line:#e2e8f0;--ink:#0f172a;--dim:#475569;--risk:#dc2626;--risk-t:#fef2f2;--wall:#d97706;--wall-t:#fffbeb;--spec:#4f46e5;--spec-t:#eef2ff;--ok:#059669;--ok-t:#ecfdf5;--polish:#e11d48;--polish-t:#fff1f2;--fog:#cbd5e1;--fog-t:#f8fafc}
*{box-sizing:border-box}
html,body{height:100%;margin:0;overflow:hidden}
body{background:var(--bg);color:var(--ink);font:13px/1.45 ui-sans-serif,system-ui,sans-serif}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
button{font:inherit;color:var(--ink);background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:5px 11px;cursor:pointer}
button:hover{background:#f1f5f9}
button:focus-visible{outline:2px solid var(--spec);outline-offset:2px}
button.primary{background:var(--ink);border-color:var(--ink);color:#fff}
button.primary:hover{background:#1e293b}
button.on{background:var(--ink);border-color:var(--ink);color:#fff}
#app{height:100%;display:grid;grid-template-rows:minmax(52px,auto) minmax(0,1fr)}
header{display:flex;align-items:center;gap:12px;padding:0 20px;background:#fff;border-bottom:1px solid var(--line);min-width:0}
header h1{font-size:14px;margin:0 8px 0 0;letter-spacing:.3px;white-space:nowrap}
header nav{display:flex;gap:4px}
header nav button{border:0;background:transparent;border-radius:6px;padding:7px 12px;color:var(--dim);font-weight:600}
header nav button.on{background:var(--spec-t);color:var(--spec)}
header .grow{flex:1}
#pulse{font:inherit;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:var(--fog-t);border:1px solid var(--line);color:var(--dim);white-space:nowrap}
#pulse.live{background:var(--spec-t);border-color:#c7d2fe;color:var(--spec)}
#pulse i{width:8px;height:8px;border-radius:50%;background:var(--fog)}
#pulse.live i{background:var(--spec);animation:blink 1.4s ease-in-out infinite}
#pulse.warn{background:var(--wall-t);border-color:var(--wall);color:var(--wall)}
#pulse.warn i{background:var(--wall)}
@keyframes blink{50%{opacity:.25}}
#health-pill{border-radius:999px;padding:3px 10px;white-space:nowrap}
#health-pill.healthy{border-color:var(--ok);color:var(--ok);background:var(--ok-t)}
#health-pill.degraded{border-color:var(--wall);color:var(--wall);background:var(--wall-t)}
#health-pill.blocked{border-color:var(--risk);color:var(--risk);background:var(--risk-t)}
#health-pop,#live-pop{position:fixed;top:56px;right:16px;width:min(420px,92vw);max-height:70vh;overflow-y:auto;background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px;box-shadow:0 10px 28px rgba(15,23,42,.18);z-index:15}
#health-pop[hidden],#live-pop[hidden]{display:none}
#health-pop .hrow,#live-pop .hrow{border-top:1px solid var(--line);padding:8px 0;color:var(--dim)}
#health-pop .hrow.critical b{color:var(--risk)}
#msg{color:var(--dim);max-width:26ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
main{min-height:0;min-width:0;overflow:hidden}
.tab[hidden]{display:none}
.tab{height:100%;min-width:0}
.split{display:grid;grid-template-columns:minmax(0,52fr) minmax(0,48fr);gap:20px;padding:20px;height:100%;min-height:0}
.pane{min-width:0;min-height:0;overflow-x:hidden;overflow-y:auto}
.page{height:100%;overflow-x:hidden;overflow-y:auto;padding:20px}
.page>*{max-width:1100px;margin-left:auto;margin-right:auto}
@media (max-width:1023px){.split{grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;overflow-y:auto;align-content:start}.pane{overflow:visible;min-height:auto}}
@media (max-width:639px){header{flex-wrap:wrap;row-gap:6px;padding:8px 12px}header nav{order:3;flex-basis:100%;flex-wrap:wrap}header nav button{padding:6px 8px}#msg{order:4;flex-basis:100%;max-width:none;white-space:normal}#msg:empty{display:none}}
h2{font-size:15px;margin:0 0 10px}
h3{font-size:13px;margin:0}
.muted{color:var(--dim)}
.pills{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}
.pills button{border-radius:999px;padding:4px 12px}
.legend{display:flex;flex-wrap:wrap;gap:10px;color:var(--dim);font-size:12px;margin-bottom:6px}
.legend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:4px;vertical-align:-1px;border:1px solid var(--fog)}
#mapwrap{position:relative;background:#fff;border:1px solid var(--line);border-radius:10px;padding:6px}
#map{width:100%;height:auto;display:block}
#map text{font-family:inherit;fill:var(--ink)}
#map .sub{fill:var(--dim);font-size:10px}
#map [data-act]{cursor:pointer}
#map .leak{fill:none;stroke:#94a3b8;stroke-width:1.5;stroke-dasharray:4 3}
#map .leak.hot{stroke:var(--risk)}
#map .pulse{fill:none;stroke:var(--spec);stroke-width:2;transform-box:fill-box;transform-origin:center;animation:pulse 1.8s ease-out infinite}
@keyframes pulse{from{transform:scale(1);opacity:.9}to{transform:scale(1.7);opacity:0}}
#pop{position:absolute;z-index:3;background:#fff;border:1px solid var(--line);border-radius:8px;box-shadow:0 6px 18px rgba(15,23,42,.15);padding:8px 10px;max-width:240px;transform:translate(-50%,10px)}
#pop[hidden]{display:none}
#pop div{margin-bottom:6px}
#runway{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-top:10px;padding:8px 12px;background:var(--ok-t);border:1px solid #a7f3d0;border-radius:8px}
#runway[hidden]{display:none}
#runway .t{font-weight:700;color:var(--ok)}
#runway .tk{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font:12px/1.4 ui-monospace,monospace;min-width:0;overflow-wrap:anywhere}
.filters{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;align-items:center}
.filters button{border-radius:999px;padding:4px 12px}
.chip{display:inline-flex;align-items:center;gap:4px;background:var(--fog-t);border:1px solid var(--line);border-radius:999px;padding:1px 9px;font-size:12px;color:var(--dim);max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--fog);border-radius:8px;box-shadow:0 1px 2px rgba(15,23,42,.05);padding:10px 12px;margin-bottom:10px;min-width:0}
.card.k-blocker{border-left-color:var(--risk)}
.card.k-wall{border-left-color:var(--wall)}
.card.k-spec{border-left-color:var(--spec)}
.card.k-runway,.card.k-build{border-left-color:var(--ok)}
.card.k-explore{border-left-color:var(--spec)}
.card.k-audit{border-left-color:var(--wall)}
.card.k-polish{border-left-color:var(--polish)}
.l1{display:flex;gap:8px;align-items:baseline;min-width:0}
.l1 h3{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.l2{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0;max-height:26px;overflow:hidden}
.l3{display:flex;gap:8px;align-items:center}
.badge{display:inline-block;border-radius:4px;padding:1px 7px;font-size:11px;font-weight:700;letter-spacing:.4px;white-space:nowrap}
.badge.blocker{background:var(--risk-t);color:var(--risk)}
.badge.wall{background:var(--wall-t);color:#92400e}
.badge.spec,.badge.explore{background:var(--spec-t);color:var(--spec)}
.badge.runway,.badge.build{background:var(--ok-t);color:var(--ok)}
.badge.audit{background:var(--wall-t);color:#92400e}
.badge.polish{background:var(--polish-t);color:var(--polish)}
.badge.plain{background:var(--fog-t);color:var(--dim);border:1px solid var(--line)}
.empty{padding:14px;border:1px dashed var(--fog);border-radius:8px;color:var(--dim);background:var(--fog-t)}
.sect{margin-bottom:22px}
.sect h2 small{font-weight:400;color:var(--dim);margin-left:6px}
.nm{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px 12px;align-items:center;border:1px solid var(--line);border-left:3px solid var(--ok);border-radius:8px;padding:10px 12px;margin-bottom:8px;background:#fff}
.nm.blocked{border-left-color:var(--wall)}
.nm .nmhead{display:flex;gap:8px;align-items:baseline;min-width:0}
.nm .nmhead h3{flex:1;min-width:0;margin:0;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.nm .nmscore{font:12px ui-monospace,monospace;color:var(--dim);white-space:nowrap}
.nm .nmwhy{grid-column:1/-1;color:var(--dim);overflow-wrap:anywhere}
#testing-story{margin-top:10px;border:1px solid var(--line);border-radius:10px;padding:12px 14px;background:#fff;min-width:0}
#testing-story h3{margin:0 0 4px}
.tshd{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;min-width:0}
.tshd h3{flex:1;min-width:0}
.tsrow{border-top:1px solid var(--line);padding:10px 0;min-width:0}
.tsrow:first-of-type{border-top:0}
.tsarea{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;min-width:0}
.tsarea h4{margin:0;flex:1;min-width:0;font-size:13px;overflow-wrap:anywhere}
.tsgrades{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0;min-width:0}
.tsmt{display:flex;gap:6px;align-items:center;min-width:0}
.tslines{color:var(--dim);overflow-wrap:anywhere}
.tsnext{color:var(--ink);overflow-wrap:anywhere;margin-top:4px}
.tsnext b{font-weight:700}
@media (max-width:639px){.tsgrade{white-space:normal}}
.wake{display:inline-block;margin-top:4px;background:var(--wall-t);border:1px solid #fde68a;border-radius:4px;padding:1px 7px;font:12px ui-monospace,monospace;overflow-wrap:anywhere}
.strip{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px;margin-bottom:20px}
@media (max-width:1023px){.strip{grid-template-columns:minmax(0,1fr)}}
.panel{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px;box-shadow:0 1px 2px rgba(15,23,42,.05);min-width:0}
.bar{position:relative;height:14px;background:#e2e8f0;border-radius:7px;overflow:hidden;margin:10px 0 6px}
.bar i{position:absolute;top:0;bottom:0;left:0;background:var(--spec)}
.bar b{position:absolute;top:0;bottom:0;background:repeating-linear-gradient(45deg,#a5b4fc,#a5b4fc 4px,#c7d2fe 4px,#c7d2fe 8px)}
.mix{display:flex;gap:16px;align-items:center}
.mix ul{list-style:none;margin:0;padding:0;flex:1;min-width:0}
.mix li{display:flex;gap:8px;align-items:center;padding:2px 0}
.mix li i{width:10px;height:10px;border-radius:50%}
.mix li span.n{flex:1}
.num{font-variant-numeric:tabular-nums}
.wavehd{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap}
.top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.top .cost{margin-left:auto;font-weight:700}
.value{font-size:14px;font-weight:400;color:var(--dim);margin:6px 0}
.seen{display:inline-block;margin-left:6px;font-size:11px;font-weight:400;color:var(--dim)}
.foot{display:flex;justify-content:space-between;align-items:center;gap:8px}
details summary{cursor:pointer;color:var(--dim);list-style:none}
details summary::-webkit-details-marker{display:none}
details[open] summary{margin-bottom:6px}
.det{color:var(--dim);overflow-wrap:anywhere;margin-top:4px}
#backdrop{position:fixed;inset:0;background:rgba(15,23,42,.35);z-index:10}
#backdrop[hidden]{display:none}
#drawer{position:fixed;top:0;right:0;bottom:0;width:min(560px,92vw);background:#fff;z-index:11;box-shadow:-8px 0 24px rgba(15,23,42,.18);transform:translateX(105%);visibility:hidden;transition:transform .2s ease,visibility .2s;overflow-y:auto;padding:18px}
#drawer.open{transform:none;visibility:visible}
#drawer h2{margin-right:60px}
#drawer .x{position:absolute;top:12px;right:14px}
#drawer .kv{margin:10px 0;overflow-wrap:anywhere}
#drawer .kv b{display:block;color:var(--dim);font-size:11px;letter-spacing:.4px;text-transform:uppercase}
.thumbs{display:flex;flex-wrap:wrap;gap:8px}
.thumb{width:120px;border:1px solid var(--line);border-radius:6px;overflow:hidden;cursor:pointer;background:#fff}
.thumb img{width:100%;height:80px;object-fit:cover;display:block}
.thumb .cap{font-size:11px;padding:2px 4px;color:var(--dim);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
#lightbox{position:fixed;inset:0;z-index:20;background:rgba(15,23,42,.8);display:grid;place-items:center;padding:20px}
#lightbox[hidden]{display:none}
#lightbox .box{background:#fff;border-radius:10px;padding:12px;max-width:min(900px,94vw);max-height:94vh;overflow:auto}
#lightbox img{max-width:100%;max-height:60vh;display:block;margin:0 auto 8px}
#lightbox textarea{width:100%;min-height:54px;font:inherit}
${REVIEW_TAB_CSS}
</style></head><body>
<div id="app">
<header>
<h1>rst-swarm</h1>
<nav>
<button id="tab-review" class="on" data-act="tab" data-tab="review">Territory &amp; Attention</button>
<button id="tab-vault" data-act="tab" data-tab="vault">Vault Memory</button>
<button id="tab-pace" data-act="tab" data-tab="pace">Pace &amp; Wave</button>
<button id="tab-next-moves" data-act="tab" data-tab="next-moves">Next moves</button>
<button id="tab-review-lanes" data-act="tab" data-tab="review-lanes">Review</button>
</nav>
<span class="grow"></span>
<span id="msg"></span>
<button id="pulse" data-act="live" aria-label="Work in flight"><i></i><span id="pulsetxt">Idle</span></button>
<button id="health-pill" data-act="health">Health: checking</button>
<button id="refresh" data-act="refresh">Refresh</button>
</header>
<main id="main">
<section id="review" class="tab">
<div class="split">
<div class="pane" id="mapPane">
<h2>Territory Map</h2>
<div id="projects" class="pills"></div>
<div class="legend"><span><i style="background:#f1f5f9"></i>Fog</span><span><i style="background:var(--wall-t);border-color:var(--wall)"></i>Wall</span><span><i style="background:var(--risk);border-color:var(--risk)"></i>Risk</span><span><i style="background:var(--ok);border-color:var(--ok)"></i>Clear</span><span><i style="background:#fff;border-color:var(--spec)"></i>Scout</span></div>
<div id="mapwrap"><svg id="map" viewBox="0 0 640 520" role="img" aria-label="Round Earth territory map"></svg><div id="pop" hidden></div></div>
<div id="testing-story" class="ts"></div>
<div id="runway" hidden></div>
</div>
<div class="pane" id="boardPane">
<h2>Notice Board</h2>
<div id="filters" class="filters"></div>
<div id="front"></div>
</div>
</div>
</section>
<section id="vault" class="tab" hidden><div class="page" id="vaultbody"></div></section>
<section id="pace" class="tab" hidden><div class="page" id="pacebody"></div></section>
<section id="next-moves" class="tab" hidden><div class="page" id="movesbody"></div></section>
${REVIEW_TAB_HTML}
</main>
</div>
<div id="backdrop" hidden data-act="close-drawer"></div>
<div id="health-pop" hidden role="dialog" aria-label="Process health"></div>
<div id="live-pop" hidden role="dialog" aria-label="Work in flight"></div>
<aside id="drawer" role="dialog" aria-label="Finding detail" aria-hidden="true"></aside>
<div id="lightbox" hidden></div>
<script>
var state={queue:[],runs:[],decisions:[],trace:{events:[]}};
${REVIEW_TAB_JS}
var territory={projects:[],scouts:[]};
var cockpit={projects:["ttech","harness","house","jobfind"],roundEarth:{},memory:{deferrals:[],calibrations:[],seams:[]},pace:null};
var testingStory=null;
var FACTORS=["Str","Fun","Dat","Int","Pla","Ope","Tim"];
var FACTOR_NAMES={Str:"Structure",Fun:"Function",Dat:"Data",Int:"Interfaces",Pla:"Platform",Ope:"Operations",Tim:"Time"};
var KINDS={blocker:"SHIP-BLOCKER",wall:"TESTABILITY WALL",spec:"SPEC QUESTION",runway:"RUNWAY"};
var PRIMARY={blocker:"Fix before ship",wall:"Build seam",spec:"Spec conference"};
var tab="review",project="ttech",filter="all",areaFilter=null,drawerKey=null,knotted={},vaultProj="all",popKey=null,lastCards=[];
function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]})}
function msg(t){document.getElementById("msg").textContent=t}
function queryAll(sel){var out=[];document.querySelectorAll(sel).forEach(function(el){out.push(el)});return out}
function money(v){return "€"+Number(v||0).toFixed(2)}
function cap1(s){s=String(s||"");return s.charAt(0).toUpperCase()+s.slice(1)}
function clip(t,n){t=String(t||"");if(t.length<=n)return t;var c=t.slice(0,n-1);var i=c.lastIndexOf(" ");if(i>n*0.4)c=c.slice(0,i);return c.replace(/[ ,;:.-]+$/,"")+"…"}
function slug(text){return String(text||"").toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"general"}
function getJson(path){return fetch(path).then(function(r){return r.json()})}
function post(path,body){
return fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||r.status);return j})})}
function refresh(){return getJson("/api/state").then(function(s){state=s;renderBoard()}).catch(function(e){msg("offline: "+e.message)})}
function fetchMap(){return getJson("/api/territory-map").then(function(g){territory=g;renderRunway();renderPulse()}).catch(function(e){msg("map offline: "+e.message)})}
function fetchCockpit(){return getJson("/api/cockpit").then(function(c){cockpit=c;renderAll()}).catch(function(e){msg("cockpit offline: "+e.message)})}
/** The Testing Story panel: the same core report testing_story returns, fetched per project. */
function fetchTestingStory(){return getJson("/api/testing-story?project="+encodeURIComponent(project)).then(function(s){testingStory=s;renderTestingStory()}).catch(function(e){msg("testing story offline: "+e.message)})}
function renderAll(){renderTabs();renderProjects();renderMap();renderBoard();renderRunway();renderTestingStory();
if(tab==="vault")renderVault();if(tab==="pace")renderPace();if(tab==="review-lanes")renderReview()}
function renderTabs(){
["review","vault","pace","next-moves","review-lanes"].forEach(function(t){
document.getElementById("tab-"+t).className=tab===t?"on":"";
document.getElementById(t).hidden=tab!==t})}
var liveWork=null;
function fetchLive(){return getJson("/api/live").then(function(l){liveWork=l;renderPulse()}).catch(function(){})}
/** The pill reads live work (dispatcher queue + runs/ traces); the map's scouts only fill in before it loads. */
function renderPulse(){var el=document.getElementById("pulse"),txt=document.getElementById("pulsetxt");
if(!liveWork){var n=(territory.scouts||[]).length;el.className=n?"live":"";txt.textContent=n?n+" scouts active":"Idle";return}
var items=liveWork.inFlight||[],d=liveWork.dispatcher||{state:"absent"};
var active=items.some(function(i){return i.state==="active"});
var warn=items.some(function(i){return i.state!=="active"})||d.state==="stale";
el.className=warn?"warn":active?"live":"";
txt.textContent=liveWork.headline+(d.state==="paused"?" · paused":d.state==="stale"?" · dispatcher stale":"");
var head='<div><b>Dispatcher: '+esc(d.state)+'</b>'+(d.heartbeatAgeS==null?"":' · heartbeat '+d.heartbeatAgeS+'s')+(d.todaySpendUsd==null?"":' · $'+Number(d.todaySpendUsd).toFixed(2)+' today')+(d.dailyCapEur==null?"":' of EUR '+d.dailyCapEur)+(d.maxConcurrent==null?"":' · '+d.maxConcurrent+' slots')+'</div>';
var rows=items.map(function(i){return '<div class="hrow"><b>'+esc(i.state)+'</b> '+esc(i.title)+'<div>'+i.activeMin+(i.deadlineMin==null?"":" of "+i.deadlineMin)+' active min ('+i.wallMin+' wall)'+(i.budgetUsd==null?"":' · budget $'+i.budgetUsd)+(i.lastEventMin==null?"":' · last event '+i.lastEventMin+' min ago')+'</div><div class="muted">'+esc(i.runId||i.id)+'</div></div>'});
document.getElementById("live-pop").innerHTML=head+(rows.join("")||'<div class="empty">Nothing in flight.</div>')}
var health=null;
var nextMoves=null;
function fetchNextMoves(){return getJson("/api/next-moves").then(function(n){nextMoves=n;if(tab==="next-moves")renderNextMoves()}).catch(function(){})}
/** The Next moves panel: one row per ranked move, with the score, the why, and Approve and Veto. */
function renderNextMoves(){
var body=document.getElementById("movesbody");if(!body)return;
var view=nextMoves;
if(!view){body.innerHTML='<div class="sect"><h2>Next moves</h2><div class="empty">Loading the ranking.</div></div>';return}
var moves=view.moves||[];
var spend=Object.keys(view.spentTodayByKey||{}).sort().map(function(k){return k+" "+money(view.spentTodayByKey[k])}).join(", ");
var held=heldCard(view);
var h='<div class="sect"><h2>Next moves<small>'+moves.length+'</small></h2>'+
'<div class="muted">Spent today: '+(spend?esc(spend):"nothing")+' of '+esc(money(view.dailyCapEur))+' cap. Ranked by weight × value × risk × unlock / cost.</div>'+held+
(moves.length?moves.map(function(m){
var s=m.score||{};
var blocked=m.blockedBy?'<span class="badge blocker">BLOCKED: '+esc(m.blockedBy)+'</span>':'';
return '<article class="nm'+(m.blockedBy?" blocked":"")+'"><div class="nmhead"><span class="badge '+(m.kind==="explore"?"explore":"build")+'">'+esc(m.kind)+'</span><h3 title="'+esc(m.title)+'">'+esc(m.project)+" · "+esc(m.title)+'</h3>'+blocked+'<span class="nmscore">'+esc([s.weight,s.value,s.risk,s.unlock].join("·")+" / "+s.cost)+'</span></div>'+
'<div class="l3"><span class="nmscore">score '+esc(s.total)+'</span><button class="primary" data-act="move-approve" data-id="'+esc(m.id)+'">Approve</button><button data-act="move-veto" data-id="'+esc(m.id)+'">Veto</button></div>'+
'<div class="nmwhy">'+esc(m.why)+'</div></article>'}).join(""):'<div class="empty">Nothing held, queued or unexplored. Quiet ground is not safe ground.</div>')+'</div>';
body.innerHTML=h}
/** The queue panel's hold control: how many are held and why, then hold builds and release builds. */
function heldCard(view){
var h=view.held||{held:0,reasons:[]};
var why=(h.reasons||[]).map(function(r){return r.count+" · "+esc(r.why)}).join("; ");
var line=h.held?(h.held+" item"+(h.held===1?"":"s")+" held ("+why+")"):"Nothing held: the engine runs what it is given.";
return '<div class="nmhold held"><b>Builds: '+line+'</b><div class="l3"><button data-act="queue-hold" data-project="'+esc(project)+'" data-kind="build">Hold builds&hellip;</button><button data-act="queue-release" data-project="'+esc(project)+'" data-kind="build">Release builds</button></div></div>'}
function fetchHealth(){return getJson("/api/health").then(function(h){health=h;renderHealth()}).catch(function(){})}
function renderHealth(){
var p=document.getElementById("health-pill"),o=health?health.overall:"healthy",n=health?health.anomalies.length:0;
p.className=o;p.textContent=o==="healthy"?"Factory: OK":o==="degraded"?(n?n+" warn":"Factory: warn"):n?n+" blocked":"Factory: blocked";
var rows=(health?health.anomalies:[]).map(function(a){
return '<div class="hrow '+esc(a.severity)+'"><b>'+esc(a.project)+'</b> '+esc(a.headline)+'<div>'+esc(a.actionHint)+'</div>'+(a.ackId?'<button data-act="health-ack" data-id="'+esc(a.ackId)+'">Acknowledge</button>':"")+'</div>'});
var bl=(health?health.backlog:[]).map(function(b){return esc(b.project)+": "+b.total+" worktrees, "+b.capturedKept+" captured"+(b.delta24h==null?"":" ("+(b.delta24h>=0?"+":"")+b.delta24h+" in 24h)")});
document.getElementById("health-pop").innerHTML='<div><b>'+esc(health?health.summaryLine:"Checking health")+'</b></div>'+(rows.join("")||'<div class="empty">No anomalies.</div>')+(bl.length?'<div class="hrow">'+bl.join("<br>")+'</div>':"")}
function projectData(){return cockpit.roundEarth[project]||{bedrock:"",nodes:[]}}
function nodeByTitle(t){var ns=projectData().nodes;for(var i=0;i<ns.length;i++)if(ns[i].title===t)return ns[i];return null}
function renderProjects(){
document.getElementById("projects").innerHTML=(cockpit.projects||[]).map(function(p){
return '<button class="'+(p===project?"on":"")+'" data-act="project" data-project="'+esc(p)+'">'+esc(p==="ttech"?"TTech":cap1(p))+'</button>'}).join("")}
function renderRunway(){
var el=document.getElementById("runway");var runway=[];
(territory.projects||[]).forEach(function(p){(p.runway||[]).forEach(function(t){runway.push(t)})});
if(!runway.length){el.hidden=true;el.innerHTML="";return}
el.hidden=false;
el.innerHTML='<span class="t">Shipping Runway</span>'+runway.map(function(t){
return '<span class="tk">'+esc(t.id)+' · <span class="chip">'+esc(t.state)+'</span> · '+esc(t.branch)+(shippable(t)?'<button data-act="ship" data-id="'+esc(t.id)+'">Ship '+esc(t.sha||"?")+' &rarr;</button>':'<span class="muted">in flight</span>')+'</span>'}).join("")}
/** Only a verified ticket ships; a queued or merging one is still in flight and shows its state alone. */
function shippable(t){return t.shippable!==false&&t.state==="verified"}
/** A grade's shape, in line with its word: the tag carries both, so colour alone never says the grade. */
function gradeShape(shape){return shape==="square"?"\u25a0":shape==="circle"?"\u25cf":shape==="triangle"?"\u25b2":shape==="cross"?"\u2715":"\u25c6"}
/** The Testing Story panel: per area its status by grade, what nobody looked at, the testing's quality, the next move. */
function renderTestingStory(){
var el=document.getElementById("testing-story");if(!el)return;
var view=testingStory;
if(!view){el.innerHTML='<div class="empty">Loading the testing story.</div>';return}
if(!view.panel){el.innerHTML='<div class="sect"><div class="tshd"><h3>Testing Story</h3></div><div class="empty">'+esc(view.line||"no testing story for this project")+'</div></div>';return}
var panel=view.panel,rows=panel.rows||[];
var h='<div class="sect"><div class="tshd"><h3>Testing Story<small> '+panel.areaCount+'</small></h3><span class="muted">Weakest evidence on the most valuable area first.</span></div>';
h+=rows.map(function(r){
var tags=(r.gradeTags||[]).map(function(g){
return '<span class="chip tsgrade" data-evidence="'+esc(g.evidence)+'"><span class="tsmt" aria-hidden="true">'+gradeShape(g.shape)+'</span>'+esc(g.label)+' '+g.count+'</span>'}).join("");
var next=r.topMove?'<div class="tsnext"><b>Next:</b> ['+esc(r.topMove.kind)+'] '+esc(r.topMove.title)+' \u00b7 score '+esc(r.topMove.score)+(r.topMove.blockedBy?' \u00b7 BLOCKED: '+esc(r.topMove.blockedBy):"")+'</div>':'<div class="tsnext muted">No ranked move for this area.</div>';
return '<article class="tsrow" data-area="'+esc(r.areaId)+'" data-depth="'+esc(r.depth)+'"><div class="tsarea"><span class="badge plain">'+esc(r.depth)+'</span><h4>'+esc(r.title)+'</h4><span class="nmscore">'+r.openRisks+' open \u00b7 '+r.staleCount+' stale</span></div>'+
'<div class="tsgrades">'+(tags||'<span class="chip">no open risk on record</span>')+'</div>'+
'<div class="tslines"><span class="muted">product:</span> '+esc(r.statusLine)+'</div>'+
'<div class="tslines">not looked at: '+esc(r.notLookedAtLine)+'</div>'+
'<div class="tslines">'+esc(r.testingLine)+'</div>'+next+'</article>'}).join("");
h+='</div>';
el.innerHTML=h}
function petalFill(s){return s==="risk"?"#dc2626":s==="clear"?"#059669":s==="wall"?"#fffbeb":"#f1f5f9"}
function petalStroke(s){return s==="risk"?"#991b1b":s==="clear"?"#047857":s==="wall"?"#d97706":"#cbd5e1"}
function nodePositions(nodes){
var pos={};
["subterranean","surface"].forEach(function(ring){
var list=nodes.filter(function(n){return n.ring===ring});
var rx=ring==="surface"?235:140,ry=ring==="surface"?185:105,start=ring==="surface"?-150:-60;
list.forEach(function(n,i){var a=(start+i*360/list.length)*Math.PI/180;
pos[n.id]={x:320+rx*Math.cos(a),y:260+ry*Math.sin(a)}})});
return pos}
function renderMap(){
var svg=document.getElementById("map");if(!svg)return;
var data=projectData(),nodes=data.nodes||[],pos=nodePositions(nodes),p=[];
p.push('<defs><marker id="arr" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#94a3b8"></path></marker></defs>');
p.push('<ellipse cx="320" cy="260" rx="250" ry="200" fill="#f8fafc" stroke="#cbd5e1" stroke-dasharray="2 4"></ellipse>');
p.push('<text class="sub" x="320" y="38" text-anchor="middle">Surface — where people live</text>');
p.push('<ellipse cx="320" cy="260" rx="150" ry="115" fill="#eef2ff" stroke="#c7d2fe" stroke-dasharray="2 4"></ellipse>');
p.push('<text class="sub" x="185" y="452" text-anchor="middle">Subterranean —<tspan x="185" dy="11">platform &amp; plumbing</tspan></text>');
p.push('<circle cx="320" cy="260" r="62" fill="#e2e8f0" stroke="#94a3b8"></circle>');
p.push('<text x="320" y="252" text-anchor="middle" font-size="11" font-weight="700">Bedrock</text>');
var bl=String(data.bedrock||"").split(" · ");
bl.forEach(function(w,i){p.push('<text class="sub" x="320" y="'+(266+i*13)+'" text-anchor="middle">'+esc(w)+'</text>')});
nodes.forEach(function(n){(n.connectsTo||[]).forEach(function(id){
var a=pos[n.id],b=pos[id];if(!a||!b)return;
var mx=(a.x+b.x)/2,my=(a.y+b.y)/2,cx=mx+(320-mx)*0.45,cy=my+(260-my)*0.45;
var hot=n.riskCount>0||n.wallCount>0;
p.push('<path class="leak'+(hot?" hot":"")+'" d="M'+a.x.toFixed(1)+','+a.y.toFixed(1)+' Q'+cx.toFixed(1)+','+cy.toFixed(1)+' '+b.x.toFixed(1)+','+b.y.toFixed(1)+'" marker-end="url(#arr)"><title>'+esc(n.title+" feeds "+id)+'</title></path>')})});
nodes.forEach(function(n){
var q=pos[n.id];if(!q)return;
var sel=areaFilter===n.title;
var stroke=n.riskCount?"#dc2626":n.wallCount?"#d97706":"#64748b";
var scouting=(n.activeScouts||[]).length>0;
p.push('<g data-node="'+esc(n.id)+'">');
if(scouting)p.push('<circle class="pulse" cx="'+q.x.toFixed(1)+'" cy="'+q.y.toFixed(1)+'" r="30"></circle>');
FACTORS.forEach(function(f,i){
var a=(-90+i*360/7)*Math.PI/180,px=q.x+36*Math.cos(a),py=q.y+36*Math.sin(a),st=(n.petals||{})[f]||"fog";
p.push('<g data-act="petal" data-node="'+esc(n.id)+'" data-factor="'+f+'" data-state="'+st+'"><circle cx="'+px.toFixed(1)+'" cy="'+py.toFixed(1)+'" r="8" fill="'+petalFill(st)+'" stroke="'+petalStroke(st)+'" stroke-width="1.5"'+(st==="fog"||st==="wall"?' stroke-dasharray="3 2"':"")+'></circle><text x="'+px.toFixed(1)+'" y="'+(py+2.5).toFixed(1)+'" text-anchor="middle" font-size="7" font-weight="700" style="fill:'+(st==="risk"||st==="clear"?"#fff":"#475569")+'">'+f+'</text><title>'+esc(n.title+" · "+FACTOR_NAMES[f]+": "+st)+'</title></g>')});
p.push('<g data-act="node" data-node="'+esc(n.id)+'"><circle cx="'+q.x.toFixed(1)+'" cy="'+q.y.toFixed(1)+'" r="22" fill="#fff" stroke="'+(sel?"#4f46e5":stroke)+'" stroke-width="'+(sel?4:2)+'"></circle>');
if(n.riskCount||n.wallCount)p.push('<text x="'+q.x.toFixed(1)+'" y="'+(q.y+4).toFixed(1)+'" text-anchor="middle" font-size="12" font-weight="700" style="fill:'+(n.riskCount?"#dc2626":"#92400e")+'">'+(n.riskCount||n.wallCount)+'</text>');
p.push('<text x="'+q.x.toFixed(1)+'" y="'+(q.y+56).toFixed(1)+'" text-anchor="middle" font-size="12" font-weight="'+(sel?"800":"600")+'">'+esc(clip(n.title,24))+'</text></g></g>')});
if(!nodes.length)p.push('<text class="sub" x="320" y="30" text-anchor="middle">No areas modelled for this project.</text>');
svg.innerHTML=p.join("");
renderPop()}
function renderPop(){
var el=document.getElementById("pop");
if(!popKey){el.hidden=true;return}
var parts=popKey.split("|"),n=null;
projectData().nodes.forEach(function(x){if(x.id===parts[0])n=x});
var pos=n?nodePositions(projectData().nodes)[n.id]:null;
if(!n||!pos){el.hidden=true;return}
el.hidden=false;el.style.left=(pos.x/640*100)+"%";el.style.top=(pos.y/520*100)+"%";
el.innerHTML='<div>Unexplored fog: <b>'+esc(n.title+" · "+FACTOR_NAMES[parts[1]])+'</b></div><button data-act="scout" data-node="'+esc(n.id)+'" data-factor="'+esc(parts[1])+'">Send scout &rarr;</button> <button data-act="pop-close">Dismiss</button>'}
function oracleKind(o){var t=String(o||"").toLowerCase();if(t.indexOf("intention")>=0||t.indexOf("spec")>=0)return "spec";if(t.indexOf("testab")>=0)return "wall";return "blocker"}
function buildCards(){
var out=[];
state.queue.forEach(function(it){
var a=it.area||{};
if(a.project!==project||!it.cockpitArea)return;
var base={it:it,project:project,area:it.cockpitArea,areaId:slug(it.cockpitArea)};
function add(kind,headline,problem,example,oracle,findingId){
var key=it.id+"|"+problem;
if(knotted[key])return;
out.push({key:key,kind:kind,headline:headline,problemText:problem,oracleKind:kind,problem:problem,example:example||"",oracle:oracle||"",findingId:findingId||null,it:it,project:project,area:base.area,areaId:base.areaId,weight:kind==="blocker"?0:kind==="wall"?1:2})}
if(it.state==="pending")(it.findings||[]).forEach(function(f){add(oracleKind(f.oracle),f.headline||clip(f.problem,90),f.problem,f.example,f.oracle,f.id)});
((it.story&&it.story.story&&it.story.story.howIsTheProduct&&it.story.story.howIsTheProduct.openRisks)||[]).forEach(function(r){add("blocker",clip(r,90),r,"","")})});
projectData().nodes.forEach(function(n){(n.wallLabels||[]).forEach(function(w){
var key="wall|"+n.id+"|"+w;if(knotted[key])return;
out.push({key:key,kind:"wall",headline:w,problemText:w,oracleKind:"wall",problem:w,example:"",oracle:"Testability",it:null,project:project,area:n.title,areaId:n.id,weight:1})})});
out.sort(function(a,b){return a.weight-b.weight});
return localDedupe(out)}
/** Same project+area+kind and the same problem ("Try A:"/"Try B:" ignored): only the newest card stays, plus a seen count. */
function localDedupe(cards){
// The oracle is part of the claim: the same words read under a different oracle are a different finding.
var folded=deduplicateCards(cards.map(function(c){return {project:c.project,areaId:c.areaId,kind:c.kind,problem:String(c.problemText||"")+" oracle:"+String(c.oracleKind||""),ts:String(c.it&&c.it.createdAt||""),card:c}}));
var byCard={};
folded.forEach(function(f){byCard[f.card.key]={card:f.card,seenCount:f.seenCount}});
var out=[];
cards.forEach(function(c){var f=byCard[c.key];if(f){out.push({card:f.card,seenCount:f.seenCount});delete byCard[c.key]}});
return out.map(function(f){f.card.seenCount=f.seenCount;return f.card})}
function seenHtml(c){return c.seenCount>1?' <span class="seen" title="seen '+c.seenCount+' times">&times;'+c.seenCount+'</span>':""}
function chipsFor(c){
var n=nodeByTitle(c.area),chips=[c.area];
if(n)chips.push(cap1(n.ring));
var imgs=(c.it&&c.it.images)||[];
if(imgs.length)chips.push(imgs.length+" screenshot"+(imgs.length===1?"":"s"));
if(c.oracle)chips.push("Oracle: "+clip(c.oracle,28));
return chips.map(function(t){return '<span class="chip">'+esc(t)+'</span>'}).join("")}
function cardHtml(c,i){
return '<article class="card k-'+c.kind+'" data-card="'+i+'"><div class="l1"><span class="badge '+c.kind+'">'+KINDS[c.kind]+'</span><h3>'+esc(c.headline)+seenHtml(c)+'</h3></div>'+
'<div class="l2">'+chipsFor(c)+'</div>'+
'<div class="l3"><button class="primary" data-act="'+(c.kind==="blocker"?"fix":c.kind==="wall"?"seam":"spec")+'" data-card="'+i+'">'+PRIMARY[c.kind]+'</button><button data-act="inspect" data-card="'+i+'">Inspect &rarr;</button></div></article>'}
function runwayItems(){var out=[];(territory.projects||[]).forEach(function(p){(p.runway||[]).forEach(function(t){out.push(t)})});return out}
function renderBoard(){
var all=buildCards();
var counts={all:all.length,blocker:0,wall:0,spec:0,runway:runwayItems().length};
all.forEach(function(c){counts[c.kind]++});
var labels=[["all","All"],["blocker","Ship-Blockers"],["wall","Testability Walls"],["spec","Spec Questions"],["runway","Runway"]];
var f=document.getElementById("filters");
f.innerHTML=labels.map(function(l){return '<button class="'+(filter===l[0]?"on":"")+'" data-act="filter" data-filter="'+l[0]+'">'+l[1]+' ('+counts[l[0]]+')</button>'}).join("")+
(areaFilter?'<span class="chip">Area: '+esc(areaFilter)+' <button data-act="clear-area" aria-label="Clear area filter" style="border:0;padding:0 2px;background:none">&times;</button></span>':"");
var host=document.getElementById("front");
if(filter==="runway"){
var rw=runwayItems();
host.innerHTML=rw.length?rw.map(function(t){return '<article class="card k-runway"><div class="l1"><span class="badge runway">RUNWAY</span><h3>'+esc(t.branch)+'</h3></div><div class="l2"><span class="chip">'+esc(t.id)+'</span><span class="chip">'+esc(t.state)+'</span><span class="chip">'+esc(t.sha||"no sha")+'</span></div><div class="l3">'+(t.shippable!==false&&t.state==="verified"?'<button class="primary" data-act="ship" data-id="'+esc(t.id)+'">Ship &rarr;</button>':'<span class="muted">In flight — not shippable yet.</span>')+'</div></article>'}).join(""):'<div class="empty">Nothing on the runway.</div>';
lastCards=[];return}
lastCards=all.filter(function(c){return (filter==="all"||c.kind===filter)&&(!areaFilter||c.area===areaFilter)});
host.innerHTML=lastCards.length?lastCards.map(cardHtml).join(""):'<div class="empty">No headline here. Quiet ground is not safe ground — check the fog on the map.</div>';
renderDrawer()}
function srcOf(it,j){var x=it.images[j];return x?"/evidence/"+encodeURIComponent(it.runId)+"/"+encodeURIComponent(x.agent)+"/"+encodeURIComponent(x.file):""}
function thumbsHtml(it){var imgs=(it&&it.images)||[];
if(!imgs.length)return '<div class="muted">No visual evidence captured for this run.</div>';
return '<div class="thumbs">'+imgs.map(function(im,j){
var m=(it.evidenceMeta||{})[im.agent+"/"+im.file]||{};
var cp=m.purpose||im.file;
return '<div class="thumb" data-act="lightbox" data-run="'+esc(it.id)+'" data-img="'+j+'" title="'+esc(cp)+'"><img alt="'+esc(im.file)+'" src="'+esc(srcOf(it,j))+'"><div class="cap">'+esc(m.suspectBlank?"suspect blank · "+cp:cp)+'</div></div>'}).join("")+'</div>'}
function currentCard(){for(var i=0;i<lastCards.length;i++)if(lastCards[i].key===drawerKey)return lastCards[i];return null}
function renderDrawer(){
var d=document.getElementById("drawer"),b=document.getElementById("backdrop");
var c=drawerKey?currentCard():null;
if(!c){d.className="";d.setAttribute("aria-hidden","true");b.hidden=true;d.innerHTML="";return}
d.className="open";d.setAttribute("aria-hidden","false");b.hidden=false;
var i=lastCards.indexOf(c);
d.innerHTML='<button class="x" data-act="close-drawer">Close</button><span class="badge '+c.kind+'">'+KINDS[c.kind]+'</span><h2>'+esc(c.headline)+'</h2><div class="l2" style="max-height:none">'+chipsFor(c)+'</div>'+
'<div class="kv"><b>Run</b>'+esc(c.it&&c.it.runId||"")+(c.it&&c.it.sha?' · '+esc(c.it.sha):"")+'</div>'+
(c.seenCount>1?'<div class="kv"><b>Seen</b>&times;'+c.seenCount+' times</div>':"")+
'<div class="kv"><b>Problem</b>'+esc(c.problem)+'</div>'+
(c.example?'<div class="kv"><b>Example</b>'+esc(c.example)+'</div>':"")+
(c.oracle?'<div class="kv"><b>Oracle</b>'+esc(c.oracle)+'</div>':"")+
'<div class="kv"><b>Screenshots</b>'+thumbsHtml(c.it)+'</div>'+
'<div class="acts"><button class="primary" data-act="'+(c.kind==="blocker"?"fix":c.kind==="wall"?"seam":"spec")+'" data-card="'+i+'">'+PRIMARY[c.kind]+'</button>'+
'<button data-act="probe" data-card="'+i+'">Probe deeper</button>'+
'<button data-act="knot" data-card="'+i+'">Knot / Defer&hellip;</button>'+
(c.findingId&&c.it?'<button data-act="retract" data-card="'+i+'">Retract: not a finding&hellip;</button>':"")+
'<button data-act="refute" data-card="'+i+'">Refute oracle&hellip;</button></div>'}
function openLightbox(it,j){
var im=it.images[j],lb=document.getElementById("lightbox");if(!im)return;
lb.hidden=false;
lb.innerHTML='<div class="box"><img alt="'+esc(im.file)+'" src="'+esc(srcOf(it,j))+'"><textarea id="imgnote" placeholder="Feedback on this image"></textarea><div class="acts"><button class="primary" data-act="img-send" data-run="'+esc(it.id)+'" data-img="'+j+'">Send feedback</button><button data-act="lightbox-close">Close</button></div></div>'}
function cardOf(b){return lastCards[Number(b.getAttribute("data-card"))]}
/** One note, one act. Every write is append-only; nothing needs a multi-field form. */
function act(b){
var kind=b.getAttribute("data-act"),c;
if(kind==="tab"){tab=b.getAttribute("data-tab");renderTabs();if(tab==="vault")renderVault();if(tab==="pace")renderPace();if(tab==="next-moves"){renderNextMoves();fetchNextMoves()}if(tab==="review-lanes"){renderReview();fetchReview()}return}
if(kind==="refresh"){refresh();fetchMap();fetchCockpit();fetchHealth();fetchLive();return}
if(kind==="live"){var lp=document.getElementById("live-pop");lp.hidden=!lp.hidden;return}
if(kind==="health"){var hp=document.getElementById("health-pop");hp.hidden=!hp.hidden;return}
if(kind==="move-approve"){var aid=b.getAttribute("data-id");
post("/api/next-moves/approve",{id:aid,by:"cockpit reviewer"})
.then(function(r){msg(r.answer||(r.ok?"queued "+aid:"refused"));return fetchNextMoves()}).catch(function(e){msg("approve failed: "+e.message)});return}
if(kind==="queue-hold"){var proj=b.getAttribute("data-project"),k=b.getAttribute("data-kind"),hw=prompt("Why hold these "+k+"s? The engine skips them until someone releases them, and the reason stays on the record.","");if(hw===null)return;
post("/api/queue/hold",{project:proj,kind:k,by:"cockpit reviewer",why:hw})
.then(function(r){msg(r.answer||(r.ok?"held":"refused"));return Promise.all([fetchNextMoves(),fetchMap()])}).catch(function(e){msg("hold failed: "+e.message)});return}
if(kind==="queue-release"){var rp=b.getAttribute("data-project"),rk=b.getAttribute("data-kind");
post("/api/queue/release",{project:rp,kind:rk,by:"cockpit reviewer"})
.then(function(r){msg(r.answer||(r.ok?"released":"refused"));return Promise.all([fetchNextMoves(),fetchMap()])}).catch(function(e){msg("release failed: "+e.message)});return}
if(kind==="move-veto"){var why=prompt("Why veto this move? It stays on the record; the ranking sorts it last.","");if(why===null)return;
post("/api/next-moves/veto",{id:b.getAttribute("data-id"),by:"cockpit reviewer",reason:why})
.then(function(){msg("vetoed "+b.getAttribute("data-id"));return fetchNextMoves()}).catch(function(e){msg("veto failed: "+e.message)});return}
if(kind==="rv-accept"||kind==="rv-reject"){rvDecide([b.getAttribute("data-id")],kind==="rv-accept"?"accept":"reject");return}
if(kind==="rv-accept-lane"){var laneIds=(b.getAttribute("data-ids")||"").split(",").filter(function(x){return x!==""});rvDecide(laneIds,"accept");return}
if(kind==="rv-integrate"){rvIntegrate();return}
if(kind==="health-ack"){post("/api/health/ack",{id:b.getAttribute("data-id"),by:"cockpit reviewer"}).then(fetchHealth).catch(function(e){msg("ack failed: "+e.message)});return}
if(kind==="project"){project=b.getAttribute("data-project");areaFilter=null;filter="all";popKey=null;drawerKey=null;renderProjects();renderMap();renderBoard();return}
if(kind==="filter"){filter=b.getAttribute("data-filter");renderBoard();return}
if(kind==="clear-area"){areaFilter=null;renderMap();renderBoard();return}
if(kind==="node"){var n=b.getAttribute("data-node"),t=null;
projectData().nodes.forEach(function(x){if(x.id===n)t=x.title});
areaFilter=areaFilter===t?null:t;popKey=null;renderMap();renderBoard();return}
if(kind==="petal"){var id=b.getAttribute("data-node"),st=b.getAttribute("data-state"),fa=b.getAttribute("data-factor"),nd=null;
projectData().nodes.forEach(function(x){if(x.id===id)nd=x});
if(!nd)return;
if(st==="fog"){popKey=id+"|"+fa;renderPop();return}
popKey=null;areaFilter=nd.title;filter=st==="wall"?"wall":"all";renderMap();renderBoard();return}
if(kind==="pop-close"){popKey=null;renderPop();return}
if(kind==="scout"){msg("scout queued for "+b.getAttribute("data-node")+" · "+b.getAttribute("data-factor"));popKey=null;renderPop();return}
if(kind==="inspect"){c=cardOf(b);if(c){drawerKey=c.key;renderDrawer()}return}
if(kind==="close-drawer"){drawerKey=null;renderDrawer();return}
if(kind==="lightbox"){var it=state.queue.filter(function(x){return x.id===b.getAttribute("data-run")})[0];if(it)openLightbox(it,Number(b.getAttribute("data-img")));return}
if(kind==="lightbox-close"){document.getElementById("lightbox").hidden=true;return}
if(kind==="img-send"){var it2=state.queue.filter(function(x){return x.id===b.getAttribute("data-run")})[0];if(!it2)return;
var im=it2.images[Number(b.getAttribute("data-img"))];
post("/api/image-feedback",{runId:it2.runId,spec:it2.spec,agent:im.agent,file:im.file,note:document.getElementById("imgnote").value})
.then(function(){msg("feedback saved");document.getElementById("lightbox").hidden=true}).catch(function(e){msg("error: "+e.message)});return}
if(kind==="ship"){decide("accepted");return}
if(kind==="retract"){c=cardOf(b);if(!c||!c.findingId||!c.it)return;
var why=prompt("Why is this not a finding? It stays in the run's record; the board hides it.","");if(!why)return;
post("/api/finding/retract",{runId:c.it.runId,findingId:c.findingId,reason:why,by:"cockpit reviewer"})
.then(function(){drawerKey=null;msg("retracted "+c.findingId);refresh()}).catch(function(e){msg("error: "+e.message)});return}
if(kind==="knot"){c=cardOf(b);if(!c)return;
var rationale=prompt("Why defer this?","not the top blocker");if(rationale===null)return;
var wake=prompt("Wake on which paths or milestone?","src/");if(wake===null)return;
post("/api/decision/knot",{project:c.project,subsystem:c.areaId,findingTitle:c.problem,rationale:rationale,wakeTrigger:wake})
.then(function(j){knotted[c.key]=true;drawerKey=null;msg("knotted "+j.note.id);renderBoard();fetchCockpit()}).catch(function(e){msg("error: "+e.message)});return}
if(kind==="refute"){c=cardOf(b);if(!c)return;
var correction=prompt("One-line correction to the oracle","ADR 00xx allows this");if(correction===null)return;
post("/api/decision/refute",{project:c.project,subsystem:c.areaId,refutedClaim:c.problem,correction:correction})
.then(function(j){knotted[c.key]=true;drawerKey=null;msg("calibrated "+j.note.id);renderBoard();fetchCockpit()}).catch(function(e){msg("error: "+e.message)});return}
if(kind==="decision-undo"){
var why=prompt("Optional reason for undoing this decision (teaches future agent calls)","");if(why===null)return;
post("/api/decision/undo",{project:b.getAttribute("data-p"),id:b.getAttribute("data-id"),reason:why,by:"pm"})
.then(function(){msg("undone "+b.getAttribute("data-id"));fetchCockpit()}).catch(function(e){msg("undo failed: "+e.message)});return}
if(kind==="queue-seam"){msg("seam queued: "+b.getAttribute("data-tool"));return}
if(kind==="queue-wave"){msg("wave queued");return}
if(kind==="queue"){msg("queued "+b.getAttribute("data-title"));return}
msg(kind+" queued");fetchMap()}
function decide(verdict){var it=state.queue.filter(function(x){return x.state==="pending"&&x.sha})[0];if(!it)return;
post("/api/decision",{runId:it.runId,spec:it.spec,sha:it.sha,worktree:it.worktree,title:it.title,verdict:verdict,note:""})
.then(function(){msg("shipped "+it.spec);return refresh()}).catch(function(e){msg("error: "+e.message)})}
function projPills(current,attr){
return '<div class="pills"><button class="'+(current==="all"?"on":"")+'" data-act="vproj" data-p="all">All projects</button>'+(cockpit.projects||[]).map(function(p){return '<button class="'+(current===p?"on":"")+'" data-act="vproj" data-p="'+esc(p)+'">'+esc(p==="ttech"?"TTech":cap1(p))+'</button>'}).join("")+'</div>'}
function memCard(kind,badge,title,lines,extra){
return '<article class="card k-'+kind+'"><div class="l1"><span class="badge '+kind+'">'+esc(badge)+'</span><h3>'+esc(title)+'</h3></div>'+lines.map(function(l){return '<div class="muted">'+esc(l)+'</div>'}).join("")+(extra||"")+'</article>'}
function renderVault(){
var body=document.getElementById("vaultbody");if(!body)return;
var m=cockpit.memory||{activity:[],deferrals:[],calibrations:[],seams:[]};
var inP=function(x){return vaultProj==="all"||x.project===vaultProj};
var a=(m.activity||[]).filter(inP),d=m.deferrals.filter(inP),c=m.calibrations.filter(inP);
var h=projPills(vaultProj);
h+='<div class="sect"><h2>Agent &amp; PM Decision Log<small>'+a.length+'</small></h2>'+(a.length?a.map(function(x){
var who=x.by==="agent"?"AGENT":"PM";
var extra=x.undone?'<div class="muted" style="margin-top:4px">Undone by '+esc(x.undone.by)+(x.undone.reason?": "+esc(x.undone.reason):"")+'</div>':'<div class="l3" style="margin-top:6px"><button data-act="decision-undo" data-p="'+esc(x.project)+'" data-id="'+esc(x.id)+'">Undo</button></div>';
return memCard(x.undone?"plain":x.by==="agent"?"spec":"wall",who+" · "+x.act.toUpperCase(),x.title,[x.area+(x.rationale?" — "+x.rationale:"")],extra)}).join(""):'<div class="empty">No logged decisions yet.</div>')+'</div>';
h+='<div class="sect"><h2>Knotted Deferrals<small>'+d.length+'</small></h2>'+(d.length?d.map(function(x){
return memCard("wall",x.area,x.headline,[x.rationale],'<span class="wake">wake: '+esc(x.wakeTrigger)+'</span>')}).join(""):'<div class="empty">Nothing deferred.</div>')+'</div>';
h+='<div class="sect"><h2>Oracle Calibrations<small>'+c.length+'</small></h2>'+(c.length?c.map(function(x){
return memCard("spec",x.area,x.claim,["Corrected: "+x.correction])}).join(""):'<div class="empty">No oracle has been refuted yet.</div>')+'</div>';
h+='<div class="sect"><h2>Testability Seam Backlog<small>'+m.seams.length+'</small></h2>'+(m.seams.length?m.seams.map(function(x){
return memCard("wall","SEAM",stripBackticks(x.tool),[x.why].concat(x.payoff?["Payoff: "+x.payoff]:[]),'<div class="l3" style="margin-top:6px"><button class="primary" data-act="queue-seam" data-tool="'+esc(x.tool)+'">Queue seam &rarr;</button></div>')}).join(""):'<div class="empty">No testability gaps reported.</div>')+'</div>';
body.innerHTML=h}
function donutHtml(donut){
var r=45,sl=donut.slices||[];
var rings=sl.filter(function(s){return s.eur>0}).map(function(s){
return '<circle cx="60" cy="60" r="'+r+'" fill="none" stroke="'+s.color+'" stroke-width="16" stroke-dasharray="'+s.dashArray+'" stroke-dashoffset="'+s.dashOffset+'" transform="rotate(-90 60 60)"><title>'+esc(s.label+" "+money(s.eur)+" ("+s.pct+"%)")+'</title></circle>'}).join("");
return '<div class="mix"><svg id="donut" width="120" height="120" viewBox="0 0 120 120" role="img" aria-label="Discipline mix"><circle cx="60" cy="60" r="'+r+'" fill="none" stroke="#e2e8f0" stroke-width="16"></circle>'+rings+'<text x="60" y="64" text-anchor="middle" font-size="13" font-weight="700" style="fill:#0f172a">'+esc(money(donut.totalEur))+'</text></svg><ul>'+
sl.map(function(s){return '<li><i style="background:'+s.color+'"></i><span class="n">'+esc(s.label)+'</span><span class="num">'+esc(money(s.eur))+'</span><span class="num muted">'+s.pct+'%</span></li>'}).join("")+'</ul></div>'}
function renderPace(){
var body=document.getElementById("pacebody");if(!body)return;
var pc=cockpit.pace;
if(!pc){body.innerHTML='<div class="muted">Loading pace plan…</div>';return}
var b=pc.bucket,h='<div class="strip"><div class="panel"><h3>Budget Burn</h3>';
if(b){var spent=b.allowanceEur?Math.min(100,b.spentEur/b.allowanceEur*100):0,plan=b.allowanceEur?Math.min(100-spent,pc.plannedEur/b.allowanceEur*100):0;
h+='<div class="muted">'+esc(b.label)+'</div><div class="bar" role="img" aria-label="Spent '+spent.toFixed(0)+' percent"><i style="width:'+spent.toFixed(1)+'%"></i><b style="left:'+spent.toFixed(1)+'%;width:'+plan.toFixed(1)+'%"></b></div>'+
'<div><b class="num">'+money(b.remainingEur)+'</b> remaining · '+b.daysLeft+' days left</div><div class="muted num">Target '+money(b.targetDailyEur)+'/day · today’s wave '+money(pc.plannedEur)+'</div>'}
else h+='<div class="empty">No enabled billing bucket has remaining allowance.</div>';
h+='</div><div class="panel"><h3>Discipline Mix</h3>'+donutHtml(pc.donut)+'</div></div>';
h+='<div class="wavehd"><h2 style="margin:0">Today’s Wave</h2><button class="primary" data-act="queue-wave">Approve &amp; Queue Wave ('+esc(money(pc.plannedEur))+')</button></div>';
h+=(pc.wave||[]).map(function(w){
var d=w.details||{};
return '<article class="card k-'+esc(w.kind)+'"><div class="top"><span class="badge plain">'+esc(w.project==="ttech"?"TTech":cap1(w.project))+'</span><span class="badge '+esc(w.kind)+'">'+esc(cap1(w.kind))+'</span><span class="badge plain">'+esc(w.ring)+'</span><span class="cost num">'+esc(money(w.eur))+'</span></div>'+
'<h3 style="margin-top:6px">'+(w.count>1?"×"+w.count+" ":"")+esc(w.headline)+'</h3><div class="value">'+esc(w.valueLine)+'</div>'+
'<div class="foot"><details><summary>Details &#9656;</summary><div class="det">'+(d.planRef?'<div>Plan: '+esc(d.planRef)+'</div>':"")+(d.scope?'<div>Scope: '+esc(d.scope)+'</div>':"")+((d.oracles||[]).length?'<div>Oracles: '+esc(d.oracles.join(", "))+'</div>':"")+'</div></details><button data-act="queue" data-title="'+esc(w.headline)+'">Queue</button></div></article>'}).join("")||'<div class="empty">No activities fit the daily budget.</div>';
body.innerHTML=h}
document.addEventListener("click",function(e){
var t=e.target;if(!t||!t.closest)return;
var el=t.closest("[data-act]");if(!el)return;
if(el.getAttribute("data-act")==="vproj"){vaultProj=el.getAttribute("data-p");renderVault();return}
act(el)});
document.addEventListener("click",function(e){
var t=e.target;
var lpop=document.getElementById("live-pop");if(lpop&&lpop.hidden===false&&!(t&&t.closest&&t.closest("#live-pop,#pulse")))lpop.hidden=true;
if(t&&t.closest&&t.closest("#health-pop,#health-pill"))return;
var hp=document.getElementById("health-pop");if(!hp.hidden)hp.hidden=true},true);
document.addEventListener("keydown",function(e){if(e.key!=="Escape")return;
var lb=document.getElementById("lightbox");
if(!lb.hidden){lb.hidden=true;return}
var lpe=document.getElementById("live-pop");if(lpe&&lpe.hidden===false)lpe.hidden=true;
var hp=document.getElementById("health-pop");if(!hp.hidden){hp.hidden=true;return}
if(drawerKey){drawerKey=null;renderDrawer()}});
var LAYOUT_CONTAINERS="#app,header,header nav,main,.split,.pane,#mapwrap,#testing-story,.tshd,.tsrow,.tsarea,.tsgrades,#runway,#projects,.legend,.filters,#front,.card,.l1,.l2,.l3,.page,.pills,.strip,.panel,.sect,.mix,.wavehd,.top,.foot,.acts,.thumbs";
function layoutName(el){if(el.id)return "#"+el.id;var p=el.parentElement,c=(el.getAttribute("class")||"").trim().split(/\\s+/)[0];
return (p?layoutName(p)+" > ":"")+el.tagName.toLowerCase()+(c?"."+c:"")+":nth-child("+((p?Array.prototype.indexOf.call(p.children,el):0)+1)+")"}
function inFlow(el){var s=getComputedStyle(el);if(s.display==="none"||s.display==="contents"||s.visibility==="hidden"||s.position==="absolute"||s.position==="fixed")return false;
var r=el.getBoundingClientRect();return r.width>0&&r.height>0}
function layoutViolations(){var out=[],T=0.5;
queryAll(LAYOUT_CONTAINERS).forEach(function(c){if(!inFlow(c))return;
var s=getComputedStyle(c),cr=c.getBoundingClientRect(),clipX=s.overflowX!=="visible",clipY=s.overflowY!=="visible";
var kids=Array.prototype.filter.call(c.children,inFlow),rects=kids.map(function(k){return k.getBoundingClientRect()});
for(var i=0;i<kids.length;i++){var a=rects[i];
for(var j=i+1;j<kids.length;j++){var b=rects[j];
if(a.left<b.right-T&&b.left<a.right-T&&a.top<b.bottom-T&&b.top<a.bottom-T)out.push(layoutName(kids[i])+" overlaps "+layoutName(kids[j]))}
if((!clipX&&(a.left<cr.left-T||a.right>cr.right+T))||(!clipY&&(a.top<cr.top-T||a.bottom>cr.bottom+T)))out.push(layoutName(kids[i])+" spills out of "+layoutName(c))}});
return out}
var layoutPending=false;
function checkLayout(){layoutPending=false;var v=layoutViolations();
document.documentElement.setAttribute("data-layout",v.length?"broken":"ok");
if(!v.length)return;console.error("layout guard: "+v.length+" violation(s)\\n"+v.join("\\n"));
var t="layout: "+v.length+" overlap/spill, see console";if(document.getElementById("msg").textContent!==t)msg(t)}
function scheduleLayout(){if(layoutPending)return;layoutPending=true;requestAnimationFrame(checkLayout)}
if(typeof MutationObserver==="function"&&typeof window!=="undefined"){
new MutationObserver(scheduleLayout).observe(document.getElementById("main"),{childList:true,subtree:true,attributes:true,attributeFilter:["hidden","class","style"]});
window.addEventListener("resize",scheduleLayout)}
refresh();
fetchMap();
fetchCockpit();
fetchTestingStory();
fetchHealth();
fetchLive();
fetchNextMoves();
setInterval(fetchHealth,60000);
setInterval(function(){var a=document.activeElement;
if(drawerKey||(a&&/input|textarea/i.test(a.tagName)))return;refresh();fetchMap();fetchCockpit();fetchLive();fetchNextMoves();fetchTestingStory()},5000);
</script></body></html>`;

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	const port = Number(process.argv[2] ?? 4710) || 4710;
	const runsDir = resolve(process.env.RUNS_DIR ?? join(import.meta.dirname, "..", "..", "runs"));
	if (!existsSync(runsDir))
		console.log(`(no runs at ${runsDir}; set RUNS_DIR to point at an existing runs/ directory)`);
	startUi(runsDir, port).then(({ url }) => console.log(`Command Center on ${url} (runs: ${runsDir})`));
}

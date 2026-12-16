/**
 * Pure core for Rapid Software Testing (RST) PROOF Debrief & Coaching.
 *
 * Turns an explore session's SBTM telemetry (summary.json), sheet.md, and FEW HICCUPS
 * oracle coverage into:
 *  1. Deterministic session telemetry & testability warnings (T/B/S split, setup drag, probe ratio)
 *  2. A Socratic PROOF + Coaching debrief prompt ("What did you learn?", "What tools would have helped?",
 *     "What restricted testing?", "Which findings were triggered live vs. read-only?")
 *  3. Structured DebriefReport parsing + human-readable Markdown rendering
 *
 * Pure TypeScript only: no filesystem, no processes, no adapters.
 */
import type { OracleCoverage } from "./hiccups.ts";

export interface RstToolStats {
	n?: number;
	ms?: number;
	errors?: number;
	maxMs?: number;
}

export interface RstSummaryJson {
	wallMs?: number;
	ms?: { T?: number; B?: number; S?: number; unaccounted?: number };
	opportunityMs?: number;
	tools?: Record<string, RstToolStats>;
}

export interface SessionTelemetry {
	wallSec: number;
	tPct: number;
	bPct: number;
	sPct: number;
	unaccountedPct: number;
	bashRuns: number;
	bashErrors: number;
	maxBashSec: number;
	probeWrites: number;
	fileReads: number;
	findings: number;
	issues: number;
	notCovered: number;
	warnings: string[];
}

export interface ChallengedFinding {
	finding: string;
	verdict: "proven" | "code-read-only" | "weak-oracle" | "duplicate";
	challenge: string;
}

export interface TestingObstacle {
	obstacle: string;
	kind: "testability" | "tooling" | "environment" | "spec-ambiguity";
	impact: string;
}

export interface ToolRequest {
	tool: string;
	why: string;
	payoff: string;
}

export interface NextCharter {
	title: string;
	sfdpotDimension: string;
	hiccupsLens: string;
	charter: string;
}

export interface DebriefReport {
	sessionId: string;
	tester: string;
	telemetry: SessionTelemetry;
	past: string;
	challengedFindings: ChallengedFinding[];
	obstacles: TestingObstacle[];
	toolRequests: ToolRequest[];
	lessonsLearned: string[];
	outlook: NextCharter[];
	coachingNote: string;
}

export function computeSessionTelemetry(summary: RstSummaryJson | undefined): SessionTelemetry {
	const wallMs = Math.max(0, Number(summary?.wallMs ?? 0));
	const tMs = Math.max(0, Number(summary?.ms?.T ?? 0));
	const bMs = Math.max(0, Number(summary?.ms?.B ?? 0));
	const sMs = Math.max(0, Number(summary?.ms?.S ?? 0));
	const uMs = Math.max(0, Number(summary?.ms?.unaccounted ?? 0));
	const totalMs = Math.max(1, wallMs || tMs + bMs + sMs + uMs);
	const pct = (ms: number) => Math.round((ms / totalMs) * 100);

	const tools = summary?.tools ?? {};
	const bashRuns = Number(tools.bash?.n ?? 0);
	const bashErrors = Number(tools.bash?.errors ?? 0);
	const maxBashSec = Math.round(Number(tools.bash?.maxMs ?? 0) / 1000);
	const probeWrites = Number(tools.write?.n ?? 0);
	const fileReads = Number(tools.read?.n ?? 0);
	const findings = Number(tools.rst_finding?.n ?? 0);
	const issues = Number(tools.rst_issue?.n ?? 0);
	const notCovered = Number(tools.rst_not_covered?.n ?? 0);

	const tPct = pct(tMs);
	const bPct = pct(bMs);
	const sPct = pct(sMs);
	const unaccountedPct = pct(uMs);

	const warnings: string[] = [];
	if (sPct > 35) {
		warnings.push(`Setup drag: ${sPct}% of session time spent in Setup (S) — treat as a testability obstacle.`);
	}
	if (bashRuns >= 4 && bashErrors / bashRuns > 0.25) {
		warnings.push(
			`High command error rate: ${bashErrors}/${bashRuns} bash calls failed (${Math.round((bashErrors / bashRuns) * 100)}%).`,
		);
	}
	if (maxBashSec >= 60) {
		warnings.push(
			`Slow probe/command: longest bash call took ${maxBashSec}s — consider a faster fixture or harness helper.`,
		);
	}
	if (bashRuns === 0 && fileReads > 0) {
		warnings.push("Reading-only session: zero bash experiments executed; findings are code-reading hypotheses only.");
	}
	if (notCovered === 0 && wallMs > 0) {
		warnings.push("Silence on coverage gaps: zero rst_not_covered entries recorded.");
	}

	return {
		wallSec: Math.round(wallMs / 1000),
		tPct,
		bPct,
		sPct,
		unaccountedPct,
		bashRuns,
		bashErrors,
		maxBashSec,
		probeWrites,
		fileReads,
		findings,
		issues,
		notCovered,
		warnings,
	};
}

export interface DebriefPromptInput {
	sessionId: string;
	tester: string;
	charter?: string;
	sheetMd: string;
	telemetry: SessionTelemetry;
	hiccups?: OracleCoverage;
}

export function buildDebriefPrompt(input: DebriefPromptInput): string {
	const t = input.telemetry;
	const blindSpots = input.hiccups?.blindSpots?.join(", ") || "unknown";
	const covered = input.hiccups?.covered?.join(", ") || "none";
	const sheetExcerpt = input.sheetMd.slice(0, 14_000);
	return [
		`You are an RST (Rapid Software Testing, Bach/Bolton) Test Lead conducting a PROOF Debrief & Coaching session for tester "${input.tester}" (session "${input.sessionId}").`,
		"",
		"Your job is BOTH skeptical review AND supportive coaching:",
		"- Challenge weak or code-read-only findings (did they actually run a probe or only read source? Is the oracle real? Did they say who it hurts?).",
		"- Ask 'What did you learn?' — surface concrete product mental-model insights and testing technique lessons.",
		"- Identify what RESTRICTED testing (setup friction, missing fixtures, flaky preview server, unobservable state, missing seams) and propose specific TOOLS or HELPERS that would make future sessions faster and deeper.",
		"- Turn the FEW HICCUPS blind spots and 'Not covered' gaps into 2-4 crisp follow-up charters tagged with SFDPOT dimension (Structure, Function, Data, Interfaces, Platform, Operations, Time) and FEW HICCUPS lens.",
		"",
		"SESSION TELEMETRY (from harness ledger):",
		`- Duration: ${t.wallSec}s | T=${t.tPct}% B=${t.bPct}% S=${t.sPct}% Unaccounted=${t.unaccountedPct}%`,
		`- Activity: ${t.bashRuns} bash runs (${t.bashErrors} errors, max ${t.maxBashSec}s), ${t.probeWrites} probe writes, ${t.fileReads} file reads`,
		`- Recorded: ${t.findings} findings, ${t.issues} issues, ${t.notCovered} not-covered`,
		`- FEW HICCUPS covered: ${covered}`,
		`- FEW HICCUPS blind spots: ${blindSpots}`,
		...(t.warnings.length ? [`- Telemetry warnings: ${t.warnings.join(" | ")}`] : []),
		...(input.charter ? ["", `ORIGINAL CHARTER:\n${input.charter}`] : []),
		"",
		"SESSION SHEET (sheet.md):",
		sheetExcerpt,
		"",
		"Return ONLY a single valid JSON object immediately (no prose, no preamble, no tool calls — you have NO tools available; everything you need is in this prompt; use single quotes inside string values, never unescaped double quotes) with this exact shape:",
		"{",
		'  "past": "1-2 sentences on what actually happened vs the charter",',
		'  "challengedFindings": [',
		'    { "finding": "short title", "verdict": "proven|code-read-only|weak-oracle|duplicate", "challenge": "concrete skeptical note" }',
		"  ],",
		'  "obstacles": [',
		'    { "obstacle": "what restricted testing", "kind": "testability|tooling|environment|spec-ambiguity", "impact": "time/depth lost" }',
		"  ],",
		'  "toolRequests": [',
		'    { "tool": "specific tool/helper/fixture name", "why": "what friction it removes", "payoff": "what deeper testing it unlocks" }',
		"  ],",
		'  "lessonsLearned": ["What we learned about the product or testing technique..."],',
		'  "outlook": [',
		'    { "title": "short charter title", "sfdpotDimension": "Time|Data|Operations|Interfaces|Platform|Function|Structure", "hiccupsLens": "e.g. History, World, Statutes", "charter": "Explore X with Y to discover Z" }',
		"  ],",
		'  "coachingNote": "2-3 sentence direct coaching takeaway for the tester and founder."',
		"}",
	].join("\n");
}

const VALID_VERDICTS = new Set(["proven", "code-read-only", "weak-oracle", "duplicate"]);
const VALID_OBSTACLE_KINDS = new Set(["testability", "tooling", "environment", "spec-ambiguity"]);

function extractJsonObject(raw: string): Record<string, unknown> {
	const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidate = (fenced ? fenced[1] : raw).trim();
	const start = candidate.indexOf("{");
	const end = candidate.lastIndexOf("}");
	if (start === -1 || end === -1 || end <= start) {
		throw new Error("debrief response did not contain a JSON object");
	}
	return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
}

export function parseDebriefResponse(
	raw: string,
	meta: { sessionId: string; tester: string; telemetry: SessionTelemetry },
): DebriefReport {
	const obj = extractJsonObject(raw);
	const asArr = (v: unknown) => (Array.isArray(v) ? v : []);
	const str = (v: unknown, fb = "") => (typeof v === "string" ? v.trim() : fb);

	const challengedFindings: ChallengedFinding[] = asArr(obj.challengedFindings)
		.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
		.map((x) => {
			const v = str(x.verdict, "code-read-only");
			return {
				finding: str(x.finding),
				verdict: (VALID_VERDICTS.has(v) ? v : "code-read-only") as ChallengedFinding["verdict"],
				challenge: str(x.challenge),
			};
		})
		.filter((x) => x.finding.length > 0);

	const obstacles: TestingObstacle[] = asArr(obj.obstacles)
		.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
		.map((x) => {
			const k = str(x.kind, "testability");
			return {
				obstacle: str(x.obstacle),
				kind: (VALID_OBSTACLE_KINDS.has(k) ? k : "testability") as TestingObstacle["kind"],
				impact: str(x.impact),
			};
		})
		.filter((x) => x.obstacle.length > 0);

	const toolRequests: ToolRequest[] = asArr(obj.toolRequests)
		.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
		.map((x) => ({
			tool: str(x.tool),
			why: str(x.why),
			payoff: str(x.payoff),
		}))
		.filter((x) => x.tool.length > 0);

	const lessonsLearned = asArr(obj.lessonsLearned)
		.map((x) => str(x))
		.filter(Boolean);

	const outlook: NextCharter[] = asArr(obj.outlook)
		.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
		.map((x) => ({
			title: str(x.title),
			sfdpotDimension: str(x.sfdpotDimension, "Function"),
			hiccupsLens: str(x.hiccupsLens, "Claims"),
			charter: str(x.charter),
		}))
		.filter((x) => x.title.length > 0 || x.charter.length > 0);

	return {
		sessionId: meta.sessionId,
		tester: meta.tester,
		telemetry: meta.telemetry,
		past: str(obj.past, "Session debriefed."),
		challengedFindings,
		obstacles,
		toolRequests,
		lessonsLearned,
		outlook,
		coachingNote: str(obj.coachingNote),
	};
}

export function renderDebriefMarkdown(report: DebriefReport): string {
	const t = report.telemetry;
	const lines: string[] = [
		`# RST PROOF Debrief & Coaching — ${report.tester}`,
		"",
		`- **Session:** \`${report.sessionId}\``,
		`- **SBTM Split:** T=${t.tPct}% · B=${t.bPct}% · S=${t.sPct}% (${t.wallSec}s total)`,
		`- **Activity:** ${t.bashRuns} bash runs (${t.bashErrors} errors, max ${t.maxBashSec}s) · ${t.probeWrites} probe writes · ${t.findings} findings · ${t.notCovered} not-covered`,
		"",
	];

	if (t.warnings.length) {
		lines.push("## Telemetry Warnings");
		for (const w of t.warnings) lines.push(`- ⚠ ${w}`);
		lines.push("");
	}

	lines.push("## Past", report.past, "");

	if (report.challengedFindings.length) {
		lines.push("## Results (Skeptical Review)");
		for (const c of report.challengedFindings) {
			lines.push(`- **[${c.verdict}] ${c.finding}:** ${c.challenge}`);
		}
		lines.push("");
	}

	if (report.obstacles.length) {
		lines.push("## Obstacles (What Restricted Testing)");
		for (const o of report.obstacles) {
			lines.push(`- **[${o.kind}] ${o.obstacle}** — ${o.impact}`);
		}
		lines.push("");
	}

	if (report.toolRequests.length) {
		lines.push("## Tools & Helpers That Would Have Helped");
		for (const tr of report.toolRequests) {
			lines.push(`- **${tr.tool}:** ${tr.why} *(Payoff: ${tr.payoff})*`);
		}
		lines.push("");
	}

	if (report.lessonsLearned.length) {
		lines.push("## What Did We Learn?");
		for (const l of report.lessonsLearned) lines.push(`- ${l}`);
		lines.push("");
	}

	if (report.outlook.length) {
		lines.push("## Outlook (Suggested Next Charters)");
		for (const n of report.outlook) {
			lines.push(`- **${n.title}** \`[${n.sfdpotDimension} · ${n.hiccupsLens}]\`: ${n.charter}`);
		}
		lines.push("");
	}

	if (report.coachingNote) {
		lines.push("## Coaching Takeaway", report.coachingNote, "");
	}

	return lines.join("\n");
}

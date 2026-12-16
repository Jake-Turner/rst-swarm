/**
 * Pure core for the Living HTSM (Heuristic Test Strategy Model) Vault & Testing Story.
 *
 * Grounded in James Bach & Michael Bolton's Rapid Software Testing:
 *  - Every subsystem has one living Product Element note factored by SFDPOT
 *    (Structure, Function, Data, Interfaces, Platform, Operations, Time)
 *    and Quality Criteria, linked to its session history and evidence.
 *  - Every gardened run synthesises a 3-part Testing Story:
 *      1. How's the product?  (discovered status, what works, open risks, what changed)
 *      2. How's the testing?  (SBTM depth, SFDPOT & FEW HICCUPS coverage vs dark areas, obstacles)
 *      3. How do we know?     (proven vs unverified claims, concrete probes/evidence, prior history)
 *
 * Pure TypeScript only: no filesystem, no processes, no adapters.
 */
import type { OracleCoverage } from "./hiccups.ts";
import type { DebriefReport, SessionTelemetry, ToolRequest } from "./rst-debrief.ts";

export const SFDPOT_DIMENSIONS = [
	"Structure",
	"Function",
	"Data",
	"Interfaces",
	"Platform",
	"Operations",
	"Time",
] as const;

export type SfdpotDimension = (typeof SFDPOT_DIMENSIONS)[number];

export const QUALITY_CRITERIA = [
	"Capability",
	"Reliability",
	"Usability",
	"Security & Privacy",
	"Accessibility",
	"Performance",
	"Compatibility",
] as const;

export type QualityCriterion = (typeof QUALITY_CRITERIA)[number];

export type ProductStatus = "healthy" | "risks-open" | "fragile" | "unknown";
export type TestingDepth = "shallow" | "moderate" | "deep";

export interface TestingStory {
	howIsTheProduct: {
		summary: string;
		working: string[];
		openRisks: string[];
		changedThisRun: string[];
	};
	howIsTheTesting: {
		summary: string;
		depth: TestingDepth;
		tbs?: { tPct: number; bPct: number; sPct: number };
		sfdpotCovered: SfdpotDimension[];
		sfdpotDark: SfdpotDimension[];
		hiccupsCovered: string[];
		hiccupsBlindSpots: string[];
		obstacles: string[];
	};
	howDoWeKnow: {
		summary: string;
		provenClaims: string[];
		unverifiedClaims: string[];
		evidenceRefs: string[];
		priorSessions: string[];
	};
}

import { DEFAULT_RISK_STALE_SESSIONS } from "./portfolio.ts";

export const EVIDENCE_GRADES = ["proven", "code-read", "weak-oracle", "refuted", "unknown"] as const;

/** How strongly the evidence behind a risk was established (from the run's debrief verdicts). */
export type EvidenceGrade = (typeof EVIDENCE_GRADES)[number];

export interface VaultRisk {
	id: string;
	risk: string;
	oracle: string;
	status: "open" | "resolved" | "watching";
	evidence: EvidenceGrade;
	lastCheckedRun: string;
	lastCheckedAt: string;
	firstSeen: string;
	lastSeen: string;
}

/**
 * Derived on read, never written: a non-resolved risk goes stale once its area has seen
 * `staleAfterSessions` or more later sessions without the risk being re-checked. The sessions a
 * risk was checked in are the note's sessions up to and including `lastCheckedRun`; a risk no
 * run ever checked (no lastCheckedRun) is measured from the note's first session.
 */
export function riskFreshness(
	risk: VaultRisk,
	note: { sessions: readonly string[] },
	staleAfterSessions: number,
): "fresh" | "stale" {
	if (risk.status === "resolved") return "fresh";
	// An unchecked risk is fresh for its first session and measured from there, like a checked one.
	const checkedAt = risk.lastCheckedRun ? note.sessions.lastIndexOf(risk.lastCheckedRun) : 0;
	const laterSessions = Math.max(0, note.sessions.length - (checkedAt + 1));
	return laterSessions >= Math.max(1, staleAfterSessions) ? "stale" : "fresh";
}

/** Target grade an LLM claimed for a risk; anything outside the enum is 'unknown'. */
function claimedEvidence(v: unknown): EvidenceGrade {
	return typeof v === "string" && (EVIDENCE_GRADES as readonly string[]).includes(v)
		? (v as EvidenceGrade)
		: "unknown";
}

/**
 * Core clamp: a risk is only 'proven' when this run's debriefs proved at least one finding.
 * With no debrief at all, nothing can be proven, so every grade is capped at 'code-read'.
 */
export function clampEvidenceGrade(claimed: EvidenceGrade, debriefs: DebriefReport[]): EvidenceGrade {
	const provenThisRun = debriefs.some((d) => d.challengedFindings.some((f) => f?.verdict === "proven"));
	if (claimed === "proven") return provenThisRun ? "proven" : "code-read";
	// 'refuted' needs proof of harm too; an unproven refutation is only a read.
	if (claimed === "refuted") return provenThisRun ? "refuted" : "code-read";
	// An ungraded risk with no debrief behind it is at best code-read.
	if (claimed === "unknown") return debriefs.length ? "unknown" : "code-read";
	return claimed;
}

export interface ProductElementNote {
	id: string;
	project: string;
	title: string;
	updatedAt: string;
	lastTestedSha: string;
	status: ProductStatus;
	sfdpot: Record<SfdpotDimension, string[]>;
	qualityCriteria: Record<string, string>;
	openRisks: VaultRisk[];
	sessions: string[];
	story: TestingStory;
}

export function emptySfdpot(): Record<SfdpotDimension, string[]> {
	return {
		Structure: [],
		Function: [],
		Data: [],
		Interfaces: [],
		Platform: [],
		Operations: [],
		Time: [],
	};
}

export function slugify(s: string): string {
	return (
		s
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "general"
	);
}

/** Maps a run's spec/title/repo into a stable canonical subsystem slug so history accumulates in one note. */
export function inferSubsystem(input: { spec?: string; title?: string; project?: string }): {
	id: string;
	title: string;
} {
	const text = `${input.spec ?? ""} ${input.title ?? ""}`.toLowerCase();
	if (/adr[-_]?0089|colour|palette|design[-_ ]?dock|photo[-_ ]?library|slice4/.test(text)) {
		return { id: "colours-lane-and-photo-library", title: "Colours Lane & Photo Library (ADR 0089)" };
	}
	if (/dental|onboard|prospect|report[-_ ]?and[-_ ]?demo/.test(text)) {
		return { id: "dental-funnel-and-demos", title: "Dental Funnel, Onboarding & Demos" };
	}
	if (/ark|church|cutover/.test(text)) {
		return { id: "ark-cutover-and-tenants", title: "Ark Cutover & Tenant Sites" };
	}
	if (/portal|act[-_ ]?as|esp|hero[-_ ]?photo|edit/.test(text)) {
		return { id: "portal-editing-and-auth", title: "Portal Editing, Roles & Act-As" };
	}
	if (/jobfind|scraper|sync|pipeline/.test(text) || input.project === "jobfind") {
		return { id: "jobfind-pipeline-and-scoring", title: "Jobfind Pipeline, Sync & Scoring" };
	}
	if (/harness|orchestrator|lease|cache|bwrap|subterranean|debrief/.test(text) || input.project === "harness") {
		return { id: "harness-orchestrator-and-sandbox", title: "Harness Orchestrator, Sandbox & RST" };
	}
	const fallbackId = slugify(input.spec || input.title || "general");
	return { id: fallbackId, title: input.title || input.spec || "General" };
}

export interface GardenPromptInput {
	project: string;
	subsystemId: string;
	subsystemTitle: string;
	runId: string;
	runKind: "explore" | "build";
	sha?: string;
	existing?: ProductElementNote;
	sheetMd?: string;
	debriefs?: DebriefReport[];
	hiccups?: OracleCoverage;
	telemetry?: SessionTelemetry;
	diffSummary?: string;
	evidenceFiles?: Array<{ file: string; purpose?: string }>;
}

export function buildGardenPrompt(input: GardenPromptInput): string {
	const existingBlock = input.existing
		? [
				"EXISTING HTSM VAULT NOTE FOR THIS SUBSYSTEM (garden & evolve this — do not lose prior proven knowledge, mark fixed risks as 'resolved', merge duplicates):",
				JSON.stringify(
					{
						status: input.existing.status,
						lastTestedSha: input.existing.lastTestedSha,
						sfdpot: input.existing.sfdpot,
						qualityCriteria: input.existing.qualityCriteria,
						openRisks: input.existing.openRisks.map((r) => ({
							...r,
							evidence: r.evidence ?? "unknown",
						})),
						priorSessions: input.existing.sessions.slice(-6),
					},
					null,
					2,
				),
			].join("\n")
		: "EXISTING HTSM VAULT NOTE: none yet (this is the first session seeding this subsystem).";

	const debriefBlock = input.debriefs?.length
		? `PROOF DEBRIEF(S) FROM THIS RUN:\n${JSON.stringify(
				input.debriefs.map((d) => ({
					tester: d.tester,
					telemetry: d.telemetry,
					past: d.past,
					challengedFindings: d.challengedFindings,
					obstacles: d.obstacles,
					lessonsLearned: d.lessonsLearned,
					coachingNote: d.coachingNote,
				})),
				null,
				2,
			).slice(0, 8000)}`
		: "";

	const verdicts = (input.debriefs ?? []).flatMap((d) =>
		(d.challengedFindings ?? []).map((f) => ({ finding: f?.finding ?? "", verdict: f?.verdict ?? "" })),
	);
	const verdictBlock = [
		"THIS RUN'S DEBRIEF VERDICTS (the only evidence that can grade a risk):",
		verdicts.length
			? JSON.stringify(verdicts, null, 2).slice(0, 4000)
			: "none (no debrief for this run — nothing can be graded 'proven'; every risk is capped at 'code-read')",
	].join("\n");

	const sheetBlock = input.sheetMd ? `SESSION SHEET EXCERPT:\n${input.sheetMd.slice(0, 6000)}` : "";
	const diffBlock = input.diffSummary ? `BUILD DIFF / VERIFICATION:\n${input.diffSummary.slice(0, 4000)}` : "";
	const evidenceBlock = input.evidenceFiles?.length
		? `VISUAL EVIDENCE:\n${input.evidenceFiles.map((e) => `- ${e.file}${e.purpose ? `: ${e.purpose}` : ""}`).join("\n")}`
		: "VISUAL EVIDENCE: none";

	return [
		`You are an RST (Rapid Software Testing) Knowledge Gardener updating the living HTSM Vault for project "${input.project}", subsystem "${input.subsystemTitle}" (id: "${input.subsystemId}").`,
		`New run to integrate: ${input.runId} (kind: ${input.runKind}${input.sha ? `, sha: ${input.sha}` : ""}).`,
		"",
		"Your job is to model and factor what we know about this subsystem using James Bach's HTSM (SFDPOT + Quality Criteria) and write a crisp, honest 3-part Testing Story for the founder to study before making a ship/fix decision:",
		"1. How's the product? (What works, what's risky/broken, what changed in this run)",
		"2. How's the testing? (How deep was it, which SFDPOT dimensions & FEW HICCUPS lenses were covered vs dark, what obstacles limited us)",
		"3. How do we know? (Which claims were proven live vs code-read-only, what evidence backs it, and how it connects to prior history)",
		"",
		existingBlock,
		"",
		debriefBlock,
		verdictBlock,
		sheetBlock,
		diffBlock,
		evidenceBlock,
		"",
		"Return ONLY a single valid JSON object immediately (no prose, no preamble, no tool calls — you have NO tools available; use single quotes inside string values, never unescaped double quotes) with this exact shape:",
		"{",
		'  "status": "healthy|risks-open|fragile|unknown",',
		'  "sfdpot": {',
		'    "Structure": ["short concrete fact about architecture/modules/files"],',
		'    "Function": ["short concrete fact about behaviour/features"],',
		'    "Data": ["short concrete fact about schemas/inputs/state/persistence"],',
		'    "Interfaces": ["short concrete fact about UI/API/CLI/events"],',
		'    "Platform": ["short concrete fact about browser/runtime/cloud/sandbox"],',
		'    "Operations": ["short concrete fact about user workflows/roles/edge ops"],',
		'    "Time": ["short concrete fact about clocks/expiry/async/ordering"]',
		"  },",
		'  "qualityCriteria": {',
		'    "Capability": "1-sentence observed status",',
		'    "Reliability": "1-sentence observed status",',
		'    "Usability": "1-sentence observed status",',
		'    "Security & Privacy": "1-sentence observed status",',
		'    "Accessibility": "1-sentence observed status",',
		'    "Performance": "1-sentence observed status",',
		'    "Compatibility": "1-sentence observed status"',
		"  },",
		'  "openRisks": [',
		'    { "id": "short-slug", "risk": "plain-English risk and who it hurts", "oracle": "[Lens] oracle", "status": "open|resolved|watching", "evidence": "proven|code-read|weak-oracle|refuted|unknown" }',
		"  EVIDENCE GRADES: 'proven' only for a finding the debrief verdicts mark proven; 'code-read' for source-reading or inferred; 'weak-oracle' for an unreliable oracle; 'refuted' when the danger was disproven (that also resolves the risk); 'unknown' when you cannot tell. A risk this run did not examine keeps its prior grade.",
		"  ],",
		'  "story": {',
		'    "howIsTheProduct": {',
		'      "summary": "2-3 sentence honest status of the product in this area",',
		'      "working": ["concrete thing observed working"],',
		'      "openRisks": ["top open risk in plain English"],',
		'      "changedThisRun": ["what this run discovered or fixed"]',
		"    },",
		'    "howIsTheTesting": {',
		'      "summary": "2-3 sentence honest assessment of testing depth and limits",',
		'      "depth": "shallow|moderate|deep",',
		'      "sfdpotCovered": ["Function", "Interfaces"],',
		'      "obstacles": ["what restricted testing"]',
		"    },",
		'    "howDoWeKnow": {',
		'      "summary": "1-2 sentences explaining the strength of our evidence",',
		'      "provenClaims": ["claim backed by live probe/test/browser"],',
		'      "unverifiedClaims": ["claim that is code-read-only or inferred"]',
		"    }",
		"  }",
		"}",
	]
		.filter(Boolean)
		.join("\n");
}

function sanitizeJsonStrings(src: string): string {
	let out = "";
	let inStr = false;
	let escaped = false;
	for (let i = 0; i < src.length; i++) {
		const ch = src[i]!;
		if (escaped) {
			out += ch;
			escaped = false;
			continue;
		}
		if (inStr) {
			if (ch === "\\") {
				out += ch;
				escaped = true;
			} else if (ch === '"') {
				out += ch;
				inStr = false;
			} else if (ch === "\n") {
				out += "\\n";
			} else if (ch === "\r") {
				out += "\\r";
			} else if (ch === "\t") {
				out += "\\t";
			} else if (ch.charCodeAt(0) < 0x20) {
				out += " ";
			} else {
				out += ch;
			}
		} else {
			if (ch === '"') inStr = true;
			out += ch;
		}
	}
	return out;
}

function extractJsonObject(raw: string): Record<string, unknown> {
	const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidate = (fenced ? fenced[1] : raw).trim();
	const start = candidate.indexOf("{");
	const end = candidate.lastIndexOf("}");
	if (start === -1 || end === -1 || end <= start) {
		throw new Error("garden response did not contain a JSON object");
	}
	return JSON.parse(sanitizeJsonStrings(candidate.slice(start, end + 1))) as Record<string, unknown>;
}

const VALID_STATUS = new Set<ProductStatus>(["healthy", "risks-open", "fragile", "unknown"]);
const VALID_DEPTH = new Set<TestingDepth>(["shallow", "moderate", "deep"]);
const VALID_RISK_STATUS = new Set(["open", "resolved", "watching"]);
const VALID_SFDPOT = new Set<string>(SFDPOT_DIMENSIONS);

function dedupeStrings(items: string[], max = 12): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const item of items) {
		const clean = item.trim();
		if (!clean) continue;
		const key = clean.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(clean);
		if (out.length >= max) break;
	}
	return out;
}

export function parseGardenResponse(
	raw: string,
	meta: {
		project: string;
		subsystemId: string;
		subsystemTitle: string;
		runId: string;
		sha?: string;
		nowIso?: string;
		existing?: ProductElementNote;
		telemetry?: SessionTelemetry;
		hiccups?: OracleCoverage;
		evidenceRefs?: string[];
		/** This run's debriefs: the only basis on which a risk may be graded 'proven'. */
		debriefs?: DebriefReport[];
	},
): ProductElementNote {
	const obj = extractJsonObject(raw);
	const nowIso = meta.nowIso ?? new Date().toISOString();
	const str = (v: unknown, fb = "") => (typeof v === "string" ? v.trim() : fb);
	const strArr = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x)).filter(Boolean) : []);

	const statusRaw = str(obj.status, meta.existing?.status ?? "unknown");
	const status: ProductStatus = VALID_STATUS.has(statusRaw as ProductStatus)
		? (statusRaw as ProductStatus)
		: "unknown";

	const sfdpotIn = (obj.sfdpot && typeof obj.sfdpot === "object" ? obj.sfdpot : {}) as Record<string, unknown>;
	const sfdpot = emptySfdpot();
	for (const dim of SFDPOT_DIMENSIONS) {
		const incoming = strArr(sfdpotIn[dim]);
		const prior = meta.existing?.sfdpot?.[dim] ?? [];
		sfdpot[dim] = dedupeStrings(incoming.length ? [...incoming, ...prior] : prior, 10);
	}

	const qcIn = (obj.qualityCriteria && typeof obj.qualityCriteria === "object" ? obj.qualityCriteria : {}) as Record<
		string,
		unknown
	>;
	const qualityCriteria: Record<string, string> = { ...(meta.existing?.qualityCriteria ?? {}) };
	for (const [k, v] of Object.entries(qcIn)) {
		const text = str(v);
		if (text) qualityCriteria[k] = text;
	}

	const debriefs = meta.debriefs ?? [];
	const existingRisksById = new Map<string, VaultRisk>();
	for (const r of meta.existing?.openRisks ?? []) existingRisksById.set(r.id, r);

	// Ungraded (pre-change) notes and risks the run did not mention keep what they had.
	const mergedRisks = new Map<string, VaultRisk>();
	for (const [id, r] of existingRisksById) {
		mergedRisks.set(id, {
			...r,
			evidence: r.evidence ?? "unknown",
			lastCheckedRun: r.lastCheckedRun ?? "",
			lastCheckedAt: r.lastCheckedAt ?? "",
		});
	}
	if (Array.isArray(obj.openRisks)) {
		for (const item of obj.openRisks) {
			if (!item || typeof item !== "object") continue;
			const rec = item as Record<string, unknown>;
			const risk = str(rec.risk);
			if (!risk) continue;
			const id = slugify(str(rec.id, risk.slice(0, 32)));
			const prev = existingRisksById.get(id);
			const st = str(rec.status, "open");
			const evidence = clampEvidenceGrade(claimedEvidence(rec.evidence), debriefs);
			mergedRisks.set(id, {
				id,
				risk,
				oracle: str(rec.oracle, prev?.oracle ?? ""),
				status:
					evidence === "refuted" ? "resolved" : ((VALID_RISK_STATUS.has(st) ? st : "open") as VaultRisk["status"]),
				evidence,
				lastCheckedRun: meta.runId,
				lastCheckedAt: nowIso,
				firstSeen: prev?.firstSeen ?? meta.runId,
				lastSeen: meta.runId,
			});
		}
	}

	const sessions = dedupeStrings([...(meta.existing?.sessions ?? []), meta.runId], 40);
	const priorSessions = (meta.existing?.sessions ?? []).filter((s) => s !== meta.runId).slice(-6);

	const storyIn = (obj.story && typeof obj.story === "object" ? obj.story : {}) as Record<string, unknown>;
	const prodIn = (
		storyIn.howIsTheProduct && typeof storyIn.howIsTheProduct === "object" ? storyIn.howIsTheProduct : {}
	) as Record<string, unknown>;
	const testIn = (
		storyIn.howIsTheTesting && typeof storyIn.howIsTheTesting === "object" ? storyIn.howIsTheTesting : {}
	) as Record<string, unknown>;
	const knowIn = (storyIn.howDoWeKnow && typeof storyIn.howDoWeKnow === "object" ? storyIn.howDoWeKnow : {}) as Record<
		string,
		unknown
	>;

	const depthRaw = str(testIn.depth, "moderate");
	const depth: TestingDepth = VALID_DEPTH.has(depthRaw as TestingDepth) ? (depthRaw as TestingDepth) : "moderate";

	const sfdpotCovered = dedupeStrings(strArr(testIn.sfdpotCovered)).filter((d): d is SfdpotDimension =>
		VALID_SFDPOT.has(d),
	);
	const coveredSet = new Set<string>(sfdpotCovered);
	const sfdpotDark = SFDPOT_DIMENSIONS.filter((d) => !coveredSet.has(d));

	const story: TestingStory = {
		howIsTheProduct: {
			summary: str(prodIn.summary, "Status updated from latest session."),
			working: dedupeStrings(strArr(prodIn.working), 8),
			openRisks: dedupeStrings(strArr(prodIn.openRisks), 8),
			changedThisRun: dedupeStrings(strArr(prodIn.changedThisRun), 8),
		},
		howIsTheTesting: {
			summary: str(testIn.summary, "Exploratory & verification session recorded."),
			depth,
			...(meta.telemetry
				? {
						tbs: {
							tPct: meta.telemetry.tPct,
							bPct: meta.telemetry.bPct,
							sPct: meta.telemetry.sPct,
						},
					}
				: {}),
			sfdpotCovered,
			sfdpotDark,
			hiccupsCovered: meta.hiccups?.covered ?? [],
			hiccupsBlindSpots: meta.hiccups?.blindSpots ?? [],
			obstacles: dedupeStrings(strArr(testIn.obstacles), 6),
		},
		howDoWeKnow: {
			summary: str(knowIn.summary, "Backed by recorded probes, logs, and session sheets."),
			provenClaims: dedupeStrings(strArr(knowIn.provenClaims), 8),
			unverifiedClaims: dedupeStrings(strArr(knowIn.unverifiedClaims), 6),
			evidenceRefs: dedupeStrings(meta.evidenceRefs ?? [], 12),
			priorSessions,
		},
	};

	return {
		id: meta.subsystemId,
		project: meta.project,
		title: meta.subsystemTitle,
		updatedAt: nowIso,
		lastTestedSha: meta.sha || meta.existing?.lastTestedSha || "",
		status,
		sfdpot,
		qualityCriteria,
		openRisks: [...mergedRisks.values()],
		sessions,
		story,
	};
}

export function renderProductElementMarkdown(
	note: ProductElementNote,
	staleAfterSessions = DEFAULT_RISK_STALE_SESSIONS,
): string {
	const s = note.story;
	const openOnly = note.openRisks.filter((r) => r.status !== "resolved");
	const stale = (r: VaultRisk) => riskFreshness(r, note, staleAfterSessions) === "stale";
	const resolvedOnly = note.openRisks.filter((r) => r.status === "resolved");

	const lines: string[] = [
		"---",
		`id: ${note.id}`,
		`project: ${note.project}`,
		`title: "${note.title.replace(/"/g, "'")}"`,
		`status: ${note.status}`,
		`updatedAt: ${note.updatedAt}`,
		`lastTestedSha: "${note.lastTestedSha}"`,
		`sessionsCount: ${note.sessions.length}`,
		`openRiskCount: ${openOnly.length}`,
		"---",
		"",
		`# ${note.title}`,
		"",
		"## The Testing Story",
		"",
		"### 1. How's the product?",
		s.howIsTheProduct.summary,
		"",
	];

	if (s.howIsTheProduct.working.length) {
		lines.push("**Observed working:**");
		for (const w of s.howIsTheProduct.working) lines.push(`- ${w}`);
		lines.push("");
	}
	if (s.howIsTheProduct.changedThisRun.length) {
		lines.push("**Changed / discovered in latest run:**");
		for (const c of s.howIsTheProduct.changedThisRun) lines.push(`- ${c}`);
		lines.push("");
	}
	if (s.howIsTheProduct.openRisks.length) {
		lines.push("**Top open risks:**");
		for (const r of s.howIsTheProduct.openRisks) lines.push(`- ${r}`);
		lines.push("");
	}

	lines.push("### 2. How's the testing?", s.howIsTheTesting.summary, "");
	lines.push(
		`- **Depth:** \`${s.howIsTheTesting.depth}\`${s.howIsTheTesting.tbs ? ` · **SBTM:** T=${s.howIsTheTesting.tbs.tPct}% B=${s.howIsTheTesting.tbs.bPct}% S=${s.howIsTheTesting.tbs.sPct}%` : ""}`,
	);
	lines.push(`- **SFDPOT covered:** ${s.howIsTheTesting.sfdpotCovered.join(", ") || "none"}`);
	lines.push(`- **SFDPOT still dark:** ${s.howIsTheTesting.sfdpotDark.join(", ") || "none"}`);
	if (s.howIsTheTesting.hiccupsCovered.length || s.howIsTheTesting.hiccupsBlindSpots.length) {
		lines.push(`- **FEW HICCUPS covered:** ${s.howIsTheTesting.hiccupsCovered.join(", ") || "none"}`);
		lines.push(`- **FEW HICCUPS blind spots:** ${s.howIsTheTesting.hiccupsBlindSpots.join(", ") || "none"}`);
	}
	if (s.howIsTheTesting.obstacles.length) {
		lines.push("- **Obstacles:**");
		for (const o of s.howIsTheTesting.obstacles) lines.push(`  - ${o}`);
	}
	lines.push("");

	lines.push("### 3. How do we know?", s.howDoWeKnow.summary, "");
	if (s.howDoWeKnow.provenClaims.length) {
		lines.push("**Proven live (probes / tests / browser):**");
		for (const p of s.howDoWeKnow.provenClaims) lines.push(`- ${p}`);
		lines.push("");
	}
	if (s.howDoWeKnow.unverifiedClaims.length) {
		lines.push("**Code-read-only / still unverified:**");
		for (const u of s.howDoWeKnow.unverifiedClaims) lines.push(`- ${u}`);
		lines.push("");
	}
	if (s.howDoWeKnow.evidenceRefs.length) {
		lines.push(`**Evidence:** ${s.howDoWeKnow.evidenceRefs.map((e) => `\`${e}\``).join(", ")}`, "");
	}

	lines.push("## HTSM Product Elements (SFDPOT)", "");
	for (const dim of SFDPOT_DIMENSIONS) {
		const facts = note.sfdpot[dim];
		lines.push(`### ${dim}`);
		if (facts.length) {
			for (const f of facts) lines.push(`- ${f}`);
		} else {
			lines.push("- *(Not yet modelled — dark area)*");
		}
		lines.push("");
	}

	if (Object.keys(note.qualityCriteria).length) {
		lines.push("## Quality Criteria", "");
		for (const [k, v] of Object.entries(note.qualityCriteria)) {
			lines.push(`- **${k}:** ${v}`);
		}
		lines.push("");
	}

	lines.push("## Risk Ledger", "");
	if (openOnly.length) {
		lines.push("### Open / Watching");
		for (const r of openOnly) {
			lines.push(
				`- **[${r.status} · ${r.evidence ?? "unknown"}${stale(r) ? " · stale" : ""}] \`${r.id}\`:** ${r.risk}${r.oracle ? ` *(${r.oracle})*` : ""} — first: \`${r.firstSeen}\`, last: \`${r.lastSeen}\``,
			);
		}
		lines.push("");
	}
	if (resolvedOnly.length) {
		lines.push("### Resolved");
		for (const r of resolvedOnly) {
			lines.push(
				`- ~~**[resolved · ${r.evidence ?? "unknown"}] \`${r.id}\`:** ${r.risk}~~ *(resolved at \`${r.lastSeen}\`)*`,
			);
		}
		lines.push("");
	}

	lines.push("## Session History", "");
	for (const sess of [...note.sessions].reverse()) {
		lines.push(`- [[sessions/${sess}|${sess}]]`);
	}
	lines.push("");

	return lines.join("\n");
}

export function renderVaultIndexMarkdown(
	project: string,
	notes: ProductElementNote[],
	toolRequests: ToolRequest[] = [],
): string {
	const lines: string[] = [
		`# HTSM Living Testing Vault — ${project}`,
		"",
		`Updated: \`${new Date().toISOString()}\` · Subsystems modelled: **${notes.length}**`,
		"",
		"## Product Status & SFDPOT Coverage",
		"",
		"| Subsystem | Status | Depth | Open Risks | SFDPOT Covered | SFDPOT Dark | Sessions |",
		"| :--- | :--- | :--- | ---: | :--- | :--- | ---: |",
	];
	for (const n of notes) {
		const openCount = n.openRisks.filter((r) => r.status !== "resolved").length;
		lines.push(
			`| [[product-elements/${n.id}\\|${n.title}]] | \`${n.status}\` | \`${n.story.howIsTheTesting.depth}\` | ${openCount} | ${n.story.howIsTheTesting.sfdpotCovered.join(", ") || "—"} | ${n.story.howIsTheTesting.sfdpotDark.join(", ") || "—"} | ${n.sessions.length} |`,
		);
	}
	lines.push("");

	if (toolRequests.length) {
		lines.push("## Top Requested Testability Tools (from Coaching Log)", "");
		for (const t of toolRequests.slice(0, 12)) {
			lines.push(`- **${t.tool}** — ${t.why}`);
		}
		lines.push("");
	}

	return lines.join("\n");
}

export interface FounderOracle {
	verdict: "accepted" | "rejected";
	spec: string;
	note: string;
	ts?: string;
}

export function inferProjectFromText(root: string | undefined, spec: string): string {
	const r = `${root ?? ""} ${spec}`.toLowerCase();
	if (/\/dev\/house|\/house\/|\bhouse-|\bwave-house-/.test(r)) return "house";
	if (r.includes("jobfind")) return "jobfind";
	if (r.includes("ttech") || r.includes("waas")) return "ttech";
	if (r.includes("/projects/harness") || r.includes("harness-")) return "harness";
	return "ttech";
}

/**
 * Renders a compact (~1.5k char) closed-loop mental model brief from the living HTSM Vault
 * plus recent Founder Oracles (from decisions.jsonl) to inject into explore/build prompts.
 */
export function renderVaultBrief(note: ProductElementNote | undefined, founderOracles: FounderOracle[] = []): string {
	if (!note && founderOracles.length === 0) return "";
	const lines: string[] = [
		"LIVING HTSM VAULT BRIEF (do not rediscover what is already known; probe dark areas & verify open risks):",
	];
	if (note) {
		lines.push(
			`- Subsystem: ${note.title} (${note.project}/${note.id}) | status=${note.status} | sessions=${note.sessions.length}${note.lastTestedSha ? ` | lastSha=${note.lastTestedSha}` : ""}`,
		);
		const openRisks = note.openRisks.filter((r) => r.status !== "resolved").slice(0, 5);
		if (openRisks.length) {
			lines.push("- Known open/watching risks:");
			for (const r of openRisks) {
				lines.push(`  * [${r.status}] ${r.id}: ${r.risk.slice(0, 160)}`);
			}
		}
		const dark = note.story.howIsTheTesting.sfdpotDark;
		if (dark.length) {
			lines.push(`- SFDPOT dark areas to probe: ${dark.join(", ")}`);
		}
		const blind = note.story.howIsTheTesting.hiccupsBlindSpots;
		if (blind.length) {
			lines.push(`- FEW HICCUPS blind spots: ${blind.join(", ")}`);
		}
		const obs = note.story.howIsTheTesting.obstacles.slice(0, 3);
		if (obs.length) {
			lines.push(`- Known testing obstacles: ${obs.map((o) => o.slice(0, 120)).join(" | ")}`);
		}
	}
	const relevantOracles = founderOracles.filter((o) => o.note.trim().length > 0).slice(-5);
	if (relevantOracles.length) {
		lines.push("- Founder Oracles (recent accept/reject preferences):");
		for (const o of relevantOracles) {
			lines.push(`  * [${o.verdict.toUpperCase()} ${o.spec || "run"}] ${o.note.slice(0, 180)}`);
		}
	}
	return lines.join("\n").slice(0, 2200);
}

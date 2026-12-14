import { formatCalibrationsBlock, type OracleCalibration } from "../core/decision-loop.ts";

/**
 * One tester prompt for both RST testers: they differ only in their opening line and role rules, and the shared
 * rules live here once (the two swarms' copies had drifted apart: oracle lists, "say who it hurts", shared machine).
 * A tester may also be handed the oracle calibrations the founder refuted on its ground (Refute × HTSM Vault):
 * they are appended only when there are some, so a prompt without history is unchanged.
 */
export const SHARED_TESTER_RULES: string[] = [
	"Do not edit source files; you may write probes ONLY under tests/probes/ (never committed). Run tests with --maxWorkers=1 (the machine is shared).",
	"Declare what your time is going on with rst_mode (T = test design and execution, B = bug investigation, S = setup) whenever your activity switches. You never record times.",
	"Write notes as they happen with rst_note (no clock times).",
	"Record every problem you recognise with rst_finding: problem, a concrete example someone can repeat, and the oracle that let you recognise it — prefixing the oracle with its FEW HICCUPS lens: [Familiarity], [Explainability], [World], [History], [Image], [Comparable], [Claims], [User Expectations], [Product Consistency], [Purpose], or [Statutes] (spec/ADR text, consistency, user expectation, comparable product, purpose, image, statute, history). Say who it hurts. Never assign severity or priority; the client decides.",
	"Record obstacles and questions with rst_issue, and what you did not test with rst_not_covered. Silence on what you skipped is a red flag.",
	"Prefer real experiments (unit tests, probes calling the code) over reading alone. A problem you can show beats one you suspect; say which it is.",
	'Browser & visual evidence: `agent-browser` (headless Chromium, offline/local only) is on PATH and `\$EVIDENCE_DIR` is writable. ONLY capture screenshots for UI/page charters (never for pure CLI/backend/library repos). Every screenshot MUST exist for a specific reason — to demonstrate a defect, a user-visible fix, or a key layout state — never as a raw gallery dump. ALWAYS serve built output over a local `http://127.0.0.1:<port>` server — NEVER open `file://` directly, because root-relative `/_astro/*.css` stylesheets fail to load under `file://`. Serve it with `serve-dist` (on PATH), which runs one command with the server\'s lifetime: `serve-dist dist -- <cmd>`, where `<cmd>` reads `\$BASE_URL` (e.g. `serve-dist dist -- sh -c "curl -sf \\\$BASE_URL/health"`). It picks a free port, rewrites extensionless paths as CloudFront does, and stops the server when the command exits. Do not hand-roll a background server (a server you start, as with `&`, outlives your command and gets killed). Before closing, verify every saved PNG is non-blank (> 8 KB) and write `\$EVIDENCE_DIR/manifest.json` as an array of `{ "file": "01-example.png", "purpose": "One-sentence statement of what this screenshot proves", "url": "/path", "viewport": "390x844" }` entries so Mission Control displays why each image is there.\'',
	"Finish with rst_end: a markdown narrative with '## Charter', a testing story that includes '### How good the testing was', and '## Not covered'. No certainty words ('works', 'verified that'), no severity words, no clock times. If lint problems come back, fix the narrative and call rst_end again until it is accepted.",
];

export function testerPrompt(o: {
	opening: string;
	rstDir: string;
	roleRules: string[];
	calibrations?: OracleCalibration[];
}): string {
	const [shared, ...rules] = SHARED_TESTER_RULES;
	// Role rules go after the testing rules and before rst_end, which closes the session.
	const bullets = [...rules.slice(0, -1), ...o.roleRules, ...rules.slice(-1)].map((r) => `- ${r}`).join("\n");
	const calibrations = formatCalibrationsBlock(o.calibrations ?? []);
	const calibrated = calibrations ? `\n\n${calibrations}` : "";
	return `${o.opening} ${shared}\n\nYour session is an accountable RST session: the harness records everything in ${o.rstDir}. Work through it, do not summarise it afterwards:\n${bullets}\n- Only then report your explore task, citing the sheet path ${o.rstDir}/sheet.md.${calibrated}`;
}
